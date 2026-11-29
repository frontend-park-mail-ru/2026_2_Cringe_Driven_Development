// bun run dev:tunnel — bun run dev с production Go команды через SSH-туннель (docs/local-development.md).
// Bun сам читает корневой .env: переменные берутся оттуда или из окружения.
import { join } from 'node:path';

import { loadGoTls } from '../../apps/bff/src/go/tls.ts';

const services = [
    {
        variable: 'IDENTITY_API_URL',
        host: 'identity.internal.cellestial.ru',
        remotePort: 8444,
        port: 18444,
        prefix: '/api/v1',
    },
    {
        variable: 'WORKSPACE_API_URL',
        host: 'workspace.internal.cellestial.ru',
        remotePort: 8445,
        port: 18445,
        prefix: '/api/v1',
    },
    {
        variable: 'ONLINECONF_API_URL',
        host: 'onlineconf.internal.cellestial.ru',
        remotePort: 8446,
        port: 18446,
        prefix: '',
    },
] as const;
const HEALTH_TIMEOUT_MS = 15_000;

/** Сообщает причину и завершает запуск с ошибкой */
function fail(message: string): never {
    console.error(`dev:tunnel: ${message}`);
    process.exit(1);
}

const required = ['DEV_TUNNEL_SSH_HOST', 'DEV_TUNNEL_BACKEND_HOST', 'BFF_KEY'] as const;
for (const name of required) {
    if (!process.env[name]) fail(`не задана переменная ${name} (корневой .env или окружение)`);
}
const { DEV_TUNNEL_SSH_HOST: sshHost, DEV_TUNNEL_BACKEND_HOST: backendHost } = process.env;
const env = { ...process.env };
for (const { variable, host, port, prefix } of services) {
    env[variable] = `https://127.0.0.1:${port}${prefix}`;
    env[`${variable}_TLS_SERVER_NAME`] = host;
}
const endpoints = services.map(({ variable }) => {
    const url = new URL(env[variable]!);
    let tls: ReturnType<typeof loadGoTls>;
    try {
        tls = loadGoTls(url, env, variable);
    } catch (err) {
        fail(err instanceof Error ? err.message : 'неверная конфигурация TLS');
    }

    return { url, tls };
});

for (const { port: PORT } of services) {
    // ExitOnForwardFailure тоже ловит занятый порт, но без понятной причины
    try {
        Bun.listen({ hostname: '127.0.0.1', port: PORT, socket: { data() {} } }).stop(true);
    } catch {
        fail(`порт 127.0.0.1:${PORT} занят: остановите прежний туннель или процесс на этом порту`);
    }
}

const ssh = Bun.spawn(
    [
        'ssh',
        '-N',
        '-o',
        'ExitOnForwardFailure=yes',
        '-o',
        'ServerAliveInterval=15',
        ...services.flatMap(({ port, remotePort }) => [
            '-L',
            `127.0.0.1:${port}:${backendHost}:${remotePort}`,
        ]),
        sshHost!,
    ],
    { stdio: ['ignore', 'inherit', 'inherit'] },
);
const sshAlive = () => ssh.exitCode === null && ssh.signalCode === null;

/** Ждёт ответа Go /health через туннель; false — SSH завершился или вышло время */
async function waitHealth({ url, tls }: (typeof endpoints)[number]): Promise<boolean> {
    const deadline = Date.now() + HEALTH_TIMEOUT_MS;
    while (sshAlive() && Date.now() < deadline) {
        try {
            const res = await fetch(new URL('/health', url), {
                signal: AbortSignal.timeout(2_000),
                tls,
                redirect: 'error',
            });
            if (res.ok) return true;
        } catch {
            // туннель ещё поднимается или gateway отказал в пробросе
        }
        await Bun.sleep(500);
    }
    return false;
}

if (!(await Promise.all(endpoints.map(waitHealth))).every(Boolean)) {
    ssh.kill();
    fail(
        sshAlive()
            ? `Identity, Workspace или OnlineConf не ответил на /health за ${HEALTH_TIMEOUT_MS / 1000} с: проверьте DEV_TUNNEL_BACKEND_HOST`
            : `SSH завершился с кодом ${ssh.exitCode}: проверьте доступ к ${sshHost}`,
    );
}

console.log(`dev:tunnel: Identity, Workspace и OnlineConf доступны через SSH`);
const root = join(import.meta.dir, '../..');

/** DEV_WORKSPACE_MOCK=1: Workspace — локальный мок, Identity и OnlineConf остаются через туннель */
let mock: ReturnType<typeof Bun.spawn> | undefined;
const devEnv = { ...env };
if (process.env.DEV_WORKSPACE_MOCK === '1') {
    mock = Bun.spawn(['bun', 'apps/bff/dev/workspace-mock.ts'], {
        cwd: root,
        env,
        stdio: ['ignore', 'inherit', 'inherit'],
    });
    devEnv.WORKSPACE_API_URL = 'http://127.0.0.1:8090/api/v1';
    delete devEnv.WORKSPACE_API_URL_TLS_SERVER_NAME;
}

const dev = Bun.spawn(['bun', 'run', 'dev'], {
    cwd: root,
    env: devEnv,
    stdio: ['inherit', 'inherit', 'inherit'],
});
process.on('exit', () => mock?.kill());

// Ctrl+C получают и dev, и ssh; скрипт ждёт, пока оба завершатся
let interrupted = false;
process.on('SIGINT', () => {
    interrupted = true;
    ssh.kill();
});
process.on('SIGTERM', () => {
    dev.kill();
    ssh.kill();
});

const first = await Promise.race([
    dev.exited.then(() => 'dev' as const),
    ssh.exited.then(() => 'ssh' as const),
]);
if (first === 'ssh' && !interrupted) {
    console.error(
        `dev:tunnel: SSH-туннель оборвался (${ssh.exitCode ?? ssh.signalCode}), останавливаю dev`,
    );
    dev.kill();
    await dev.exited;
    process.exit(1);
}
ssh.kill();
await ssh.exited;
process.exit(dev.exitCode ?? 1);
