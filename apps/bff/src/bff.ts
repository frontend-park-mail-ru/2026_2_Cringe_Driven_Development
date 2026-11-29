import { type App, createApp } from './app.ts';
import { createHtmlHandler } from './html.ts';

/**
 * BFF целиком: HTTP API, HTML, публичные файлы.
 * @param template проверенный HTML-шаблон клиента
 * @param publicFiles публичные файлы по имени
 * @param adminTemplate HTML админки OnlineConf
 * @returns обработчик HTTP-запросов
 */
export function createBff(
    template: string,
    publicFiles: Map<string, Bun.BunFile>,
    adminTemplate?: string,
): App {
    return createApp({ template, publicFiles, html: createHtmlHandler(template, adminTemplate) });
}
