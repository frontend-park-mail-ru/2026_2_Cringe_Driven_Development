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
const MOCK_PORT = 8090;
/** DEV_WORKSPACE_MOCK=1: Workspace — локальный мок, в туннель и проверки он не входит */
const mocked = process.env.DEV_WORKSPACE_MOCK === '1';
const tunneled = services.filter(({ variable }) => !(mocked && variable === 'WORKSPACE_API_URL'));
const names = mocked ? 'Identity и OnlineConf' : 'Identity, Workspace и OnlineConf';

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
for (const { variable, host, port, prefix } of tunneled) {
    env[variable] = `https://127.0.0.1:${port}${prefix}`;
    env[`${variable}_TLS_SERVER_NAME`] = host;
}
const endpoints = tunneled.map(({ variable }) => {
    const url = new URL(env[variable]!);
    let tls: ReturnType<typeof loadGoTls>;
    try {
        tls = loadGoTls(url, env, variable);
    } catch (err) {
        fail(err instanceof Error ? err.message : 'неверная конфигурация TLS');
    }

    return { url, tls };
});

for (const PORT of [...tunneled.map(({ port }) => port), ...(mocked ? [MOCK_PORT] : [])]) {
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
        ...tunneled.flatMap(({ port, remotePort }) => [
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
            ? `один из сервисов (${names}) не ответил на /health за ${HEALTH_TIMEOUT_MS / 1000} с: проверьте DEV_TUNNEL_BACKEND_HOST`
            : `SSH завершился с кодом ${ssh.exitCode}: проверьте доступ к ${sshHost}`,
    );
}

console.log(`dev:tunnel: ${names} доступны через SSH`);
const root = join(import.meta.dir, '../..');

let mock: ReturnType<typeof Bun.spawn> | undefined;
const devEnv = { ...env };
if (mocked) {
    const ready = Promise.withResolvers<boolean>();
    mock = Bun.spawn(['bun', 'apps/bff/dev/workspace-mock.ts'], {
        cwd: root,
        env,
        stdio: ['ignore', 'inherit', 'inherit'],
        ipc(message) {
            if (message === 'ready') ready.resolve(true);
        },
    });
    process.on('exit', () => mock?.kill());
    const started = await Promise.race([
        ready.promise,
        mock.exited.then(() => false),
        Bun.sleep(HEALTH_TIMEOUT_MS).then(() => false),
    ]);
    if (!started) {
        ssh.kill();
        fail('мок Workspace не запустился: причина выше');
    }
    devEnv.WORKSPACE_API_URL = `http://127.0.0.1:${MOCK_PORT}/api/v1`;
    delete devEnv.WORKSPACE_API_URL_TLS_SERVER_NAME;
}

const dev = Bun.spawn(['bun', 'run', 'dev'], {
    cwd: root,
    env: devEnv,
    stdio: ['inherit', 'inherit', 'inherit'],
});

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
    ...(mock ? [mock.exited.then(() => 'mock' as const)] : []),
]);
if (first !== 'dev' && !interrupted) {
    console.error(
        first === 'ssh'
            ? `dev:tunnel: SSH-туннель оборвался (${ssh.exitCode ?? ssh.signalCode}), останавливаю dev`
            : `dev:tunnel: мок Workspace завершился (${mock?.exitCode ?? mock?.signalCode}), останавливаю dev`,
    );
    dev.kill();
    ssh.kill();
    await dev.exited;
    process.exit(1);
}
ssh.kill();
await Promise.all([ssh.exited, dev.exited]);
process.exit(dev.exitCode ?? 1);
