// Точка входа BFF: запросы принимаются только после проверки конфигурации, шаблона и public.
import { once } from 'node:events';
import { dirname, join } from 'node:path';

import { createBff } from './bff.ts';
import { env } from './env.ts';
import { loadClientAssets, loadPublicFiles } from './public.ts';
import { createHttpServer } from './server.ts';
import { loadTemplate } from './template.ts';

/** Сколько ждать завершения текущих запросов при остановке. */
const STOP_TIMEOUT_MS = 10_000;

async function start(): Promise<void> {
    let template: string;
    let publicFiles: Map<string, Bun.BunFile>;
    let adminTemplate: string | undefined;
    try {
        template = await loadTemplate(env.HTML_TEMPLATE);
        // HTML админки OnlineConf — из той же сборки; в bun run dev сборки нет, админка там на своём Vite
        if (!env.SKIP_PUBLIC_FILES) {
            adminTemplate = await Bun.file(
                join(dirname(env.HTML_TEMPLATE), 'onlineconf.html'),
            ).text();
        }
        publicFiles = env.SKIP_PUBLIC_FILES
            ? new Map()
            : await loadPublicFiles(dirname(env.HTML_TEMPLATE));
        if (env.SERVE_CLIENT_ASSETS) {
            const assets = await loadClientAssets(dirname(env.HTML_TEMPLATE));
            publicFiles = new Map([...publicFiles, ...assets]);
        }
    } catch (err) {
        console.error(err instanceof Error ? err.message : String(err));
        process.exit(1);
    }

    const server = createHttpServer(
        createBff(template, publicFiles, adminTemplate),
        env.APP_ORIGIN,
    );
    await once(server.listen(env.PORT), 'listening');
    console.log(
        JSON.stringify({ time: new Date().toISOString(), msg: 'listening', port: env.PORT }),
    );

    let stopping = false;
    const stop = async (): Promise<void> => {
        if (stopping) return;
        stopping = true;
        /** Принудительная остановка, если текущие запросы не завершились к сроку */
        const force = setTimeout(() => server.closeAllConnections(), STOP_TIMEOUT_MS);
        // новые запросы не принимаются, текущие завершаются
        await new Promise<void>((resolve) => server.close(() => resolve()));
        clearTimeout(force);
        process.exit(0);
    };
    process.on('SIGTERM', () => void stop());
    process.on('SIGINT', () => void stop());
}

await start();
