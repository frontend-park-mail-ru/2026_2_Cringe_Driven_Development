import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { linkedIssues, type LinkedIssue } from './catalog.ts';
import { checkSha, isSha, need, output, ReleaseError } from './env.ts';
import { api, runUrl } from './github.ts';
import {
    findRelease,
    isManifestKeysError,
    listReleases,
    tagOf,
    verifyRelease,
    type GitHubRelease,
} from './releases.ts';

/** Состав конкретного диапазона, независимо от Telegram и доски. */
export interface ChangeReport {
    /** null — база неизвестна */
    baseSha: string | null;
    headSha: string;
    prs: { number: number; title: string; url: string; mergeSha: string }[];
    issues: LinkedIssue[];
    /** false — состав недоступен, `prs` и `issues` не заполнены */
    complete: boolean;
}

/** Операция, для которой подготовлен локальный отчёт. */
export type ReleaseKind = 'publish' | 'deploy' | 'rollback';

/** Состав одной операции в текущем job, без повторного чтения GitHub. */
export interface OperationReport {
    kind: ReleaseKind;
    sha: string;
    report: ChangeReport;
    diagnostic?: ReportDiagnostic;
}

const reportStages = {
    base: 'Выбор базы выпуска',
    range: 'Построение диапазона изменений',
    summary: 'Запись Summary',
};

interface ReportDiagnostic {
    stage: keyof typeof reportStages;
    candidateSha?: string;
    detail: string;
}

// Локальный файл читается в другом процессе. Разрешены сообщения из известных шаблонов.
const gitHubFailure = new RegExp(
    [
        /^GitHub operation=(?:download-release-asset|GET-(?:releases|git-ref|git-tags|actions-runs|actions-workflows|compare|commits)|LinkedIssues)/,
        /(?: pr=[1-9][0-9]{0,15})?(?: sha=[0-9a-f]{40})?(?: asset=(?:release\.json|SHA256SUMS))?/,
        / stage=(?:request|response|body)/,
        / category=(?:timeout|network|http|rate-limit|invalid-json|graphql|invalid-endpoint|invalid-response|integrity-size|integrity-digest)/,
        /(?: status=[1-5][0-9]{2})?(?: requestId=[A-Fa-f0-9]+(?::[A-Fa-f0-9]+){1,5})?/,
        / attempt=[1-3] decision=stop/,
        /(?: delayMs=[0-9]+ retryAt=(?:[0-9]{4}|[+-][0-9]{6})-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z)?$/,
    ]
        .map((part) => part.source)
        .join(''),
);
const verificationFailures = [
    /^release\.json: (?:ожидается объект|некорректный JSON|некорректное поле (?:sha|image_ref|image_id|assets|ci_run|ci_run_attempt|publication_run|notification(?:\.(?:base_sha|report_url|run_attempt))?))$/,
    /^SHA256SUMS: (?:неверный формат, имя файла или повтор суммы|нужны суммы frontend-dist\.tar\.gz, bff-image\.tar\.gz, release\.json|сумма (?:frontend-dist\.tar\.gz|bff-image\.tar\.gz|release\.json) не совпадает с digest GitHub)$/,
    /^(?:Некорректный ID|нет загруженного|у|размер) (?:frontend-dist\.tar\.gz|bff-image\.tar\.gz|release\.json|SHA256SUMS)(?: нет digest GitHub| вне \(0, 2 GiB\))?$/,
    /^(?:release\.json|SHA256SUMS) больше [0-9]{1,9} байт$/,
    /^(?:Тег выпуска должен быть release-[0-9a-f]{40}|Тег выпуска должен указывать на commit|Commit тега release-[0-9a-f]{40} не совпадает с SHA выпуска)$/,
    /^release-[0-9a-f]{40} (?:— prerelease|— draft, выпуск не готов|не immutable: включите immutable releases)$/,
    /^Выпуск содержит лишний или повторный asset$/,
    /^(?:Недоверенный источник (?:сборки|публикации)|Недоверенная попытка публикации) [0-9a-f]{40}$/,
    /^(?:(?:Недоверенный источник|Недоверенный workflow ID|Некорректный SHA) run [1-9][0-9]{0,15}|Некорректный run ID)$/,
    /^У [0-9a-f]{40} несколько Releases: выпуск неоднозначен$/,
    /^(?:Неполные closingIssuesReferences|Некорректная связанная issue|Нет нового курсора closingIssuesReferences)$/,
    /^(?:Не удалось прочитать предков выпуска|Некорректный диапазон отчёта|Неполный диапазон отчёта|Некорректный список связанных PR|Некорректный связанный PR)$/,
];
const unknownFailure = 'Не удалось подготовить состав изменений';
const summaryFailure = 'Не удалось записать Summary';
const invalidCompareSha = 'Некорректный SHA коммита в диапазоне отчёта';

function validDetail(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        value.length <= 512 &&
        !/[\r\n]/.test(value) &&
        (value === unknownFailure ||
            value === summaryFailure ||
            value === invalidCompareSha ||
            isManifestKeysError(value) ||
            (gitHubFailure.test(value) &&
                (value.match(/ requestId=([^ ]+)/)?.[1]?.length ?? 0) <= 80) ||
            verificationFailures.some((rule) => rule.test(value)))
    );
}

function diagnosticLine(value: unknown): string | undefined {
    if (!object(value)) return;
    const { stage, candidateSha, detail } = value;
    if (
        (stage !== 'base' && stage !== 'range' && stage !== 'summary') ||
        (candidateSha !== undefined && (stage !== 'base' || !validSha(candidateSha))) ||
        !validDetail(detail)
    )
        return;
    return `${reportStages[stage]}${candidateSha ? ` sha=${candidateSha}` : ''}: ${detail}`;
}

function object(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function positiveNumber(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function validSha(value: unknown): value is string {
    return typeof value === 'string' && isSha(value);
}

/** Читает полный отчёт текущей операции из обязательного локального файла, без сети. */
export async function readOperationReport(kind: ReleaseKind, sha: string): Promise<ChangeReport> {
    checkSha(sha);
    let operation: unknown;
    try {
        operation = JSON.parse(readFileSync(need('RELEASE_REPORT_FILE'), 'utf8'));
    } catch {
        throw new ReleaseError('Не удалось прочитать локальный отчёт операции');
    }
    if (!object(operation) || operation.kind !== kind || operation.sha !== sha)
        throw new ReleaseError('Локальный отчёт относится к другой операции');
    const report = operation.report;
    if (object(report) && report.complete === false) {
        const { baseSha, headSha, prs, issues } = report;
        if (
            (baseSha === null || validSha(baseSha)) &&
            validSha(headSha) &&
            (kind === 'rollback'
                ? baseSha === sha || (baseSha === null && headSha === sha)
                : headSha === sha) &&
            Array.isArray(prs) &&
            !prs.length &&
            Array.isArray(issues) &&
            !issues.length
        ) {
            const cause = diagnosticLine(operation.diagnostic);
            throw new ReleaseError(
                `Неполный отчёт операции: карточки не обновлены${cause ? `. ${cause}` : ''}`,
            );
        }
    }
    if (
        !object(report) ||
        report.complete !== true ||
        !validSha(report.baseSha) ||
        !validSha(report.headSha) ||
        (kind === 'rollback' ? report.baseSha !== sha : report.headSha !== sha) ||
        !Array.isArray(report.prs) ||
        !report.prs.every(
            (pr: unknown) =>
                object(pr) &&
                positiveNumber(pr.number) &&
                typeof pr.title === 'string' &&
                typeof pr.url === 'string' &&
                validSha(pr.mergeSha),
        ) ||
        !Array.isArray(report.issues) ||
        !report.issues.every(
            (issue: unknown) =>
                object(issue) &&
                typeof issue.id === 'string' &&
                issue.id.length > 0 &&
                positiveNumber(issue.number) &&
                typeof issue.title === 'string' &&
                typeof issue.repo === 'string' &&
                issue.repo.length > 0 &&
                Array.isArray(issue.prNumbers) &&
                issue.prNumbers.every(positiveNumber),
        )
    )
        throw new ReleaseError('Неполный или некорректный локальный отчёт операции');
    return report as unknown as ChangeReport;
}

/** Читает только PR фактического диапазона и их закрывающие связи. */
export async function readChangeReport(
    repo: string,
    baseSha: string | null,
    headSha: string,
): Promise<ChangeReport> {
    if (repo !== need('GITHUB_REPOSITORY')) throw new ReleaseError('Чужой репозиторий отчёта');
    const report: ChangeReport = {
        baseSha,
        headSha: checkSha(headSha),
        prs: [],
        issues: [],
        complete: false,
    };
    if (baseSha === null) return report;
    checkSha(baseSha);
    if (baseSha === headSha) return { ...report, complete: true };
    const commits = new Set<string>();
    for (let page = 1; ; page++) {
        const batch = await api<{ total_commits: number; commits: unknown[] }>(
            `/compare/${baseSha}...${headSha}?per_page=100&page=${page}`,
        );
        if (
            !Number.isSafeInteger(batch.total_commits) ||
            batch.total_commits < 0 ||
            !Array.isArray(batch.commits)
        )
            throw new ReleaseError('Некорректный диапазон отчёта');
        const previous = commits.size;
        for (const commit of batch.commits) {
            if (!object(commit) || !validSha(commit.sha)) throw new ReleaseError(invalidCompareSha);
            commits.add(commit.sha);
        }
        if (commits.size === batch.total_commits) break;
        if (commits.size <= previous || commits.size > batch.total_commits)
            throw new ReleaseError('Неполный диапазон отчёта');
    }
    const prs = new Map<number, ChangeReport['prs'][number]>();
    for (const commit of commits) {
        for (let page = 1; ; page++) {
            const rows = await api<
                {
                    number: number;
                    title: string;
                    merged_at: string | null;
                    merge_commit_sha: string | null;
                }[]
            >(`/commits/${commit}/pulls?per_page=100&page=${page}`);
            if (!Array.isArray(rows)) throw new ReleaseError('Некорректный список связанных PR');
            for (const row of rows) {
                if (!row.merged_at || !row.merge_commit_sha || !commits.has(row.merge_commit_sha))
                    continue;
                if (
                    !Number.isSafeInteger(row.number) ||
                    row.number <= 0 ||
                    typeof row.title !== 'string'
                )
                    throw new ReleaseError('Некорректный связанный PR');
                prs.set(row.number, {
                    number: row.number,
                    title: row.title,
                    url: `https://github.com/${repo}/pull/${row.number}`,
                    mergeSha: row.merge_commit_sha,
                });
            }
            if (rows.length < 100) break;
        }
    }
    report.prs = [...prs.values()].toSorted((a, b) => a.number - b.number);
    const issues = new Map<string, LinkedIssue>();
    for (const pr of report.prs) {
        for (const issue of await linkedIssues(pr.number)) {
            const existing = issues.get(issue.id);
            if (existing) existing.prNumbers.push(pr.number);
            else issues.set(issue.id, issue);
        }
    }
    report.issues = [...issues.values()];
    report.complete = true;
    return report;
}

/** Экранирует текст для Markdown и сводит его в одну строку. */
function markdown(value: string): string {
    return value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replace(/[\\`*_[\]()]/g, '\\$&')
        .replace(/[\r\n]+/g, ' ');
}

/** Строки состава изменений: диапазон, сравнение, PR и закрытые ими задачи. */
function changeLines(report: ChangeReport): string[] {
    const lines = [`${report.baseSha ?? 'база неизвестна'} → ${report.headSha}`];
    if (!report.complete) {
        lines.push('Отчёт неполный: состав изменений недоступен');
        return lines;
    }
    const repo = need('GITHUB_REPOSITORY');
    lines.push(
        `[Сравнение версий](https://github.com/${repo}/compare/${report.baseSha}...${report.headSha})`,
    );
    for (const pr of report.prs) {
        lines.push(`- [#${pr.number}: ${markdown(pr.title)}](${pr.url})`);
        for (const issue of report.issues.filter((item) => item.prNumbers.includes(pr.number)))
            lines.push(
                `  - [${markdown(issue.title)}](https://github.com/${issue.repo}/issues/${issue.number})`,
            );
    }
    if (!report.prs.length) lines.push('Связанных PR нет');
    return lines;
}

/** Публикует полный отчёт в Summary текущего шага, без сетевых отправок. */
function writeChangeSummary(report: ChangeReport, diagnostic?: ReportDiagnostic): string | null {
    const path = process.env.GITHUB_STEP_SUMMARY;
    if (!path) return null;
    const lines = ['## Состав выпуска', ...changeLines(report)];
    if (!report.complete) {
        const cause = diagnostic ? diagnosticLine(diagnostic) : 'База выпуска отсутствует';
        if (cause) lines.push(markdown(cause));
        lines.push('Отчёт неполный, поэтому карточки не обновлены.');
    }
    const url = report.complete ? `${runUrl()}#summary` : null;
    appendFileSync(path, `${lines.join('\n\n')}\n`);
    return url;
}

/**
 * Описание GitHub Release: SHA, изменения, CI, pull по digest и проверка архивов. Неполный отчёт
 * показывается явно; описание редактируемое и состав не доказывает.
 * @param sha полный SHA
 * @param imageRef образ по digest
 * @param ciRun run исходной сборки
 * @param [report] отчёт публикации; undefined — состав недоступен
 * @returns Markdown
 */
export function releaseBody(
    sha: string,
    imageRef: string,
    ciRun: string,
    report?: ChangeReport,
): string {
    return [
        `SHA: \`${sha}\``,
        '## Изменения',
        ...(report ? changeLines(report) : ['Отчёт неполный: состав изменений недоступен']),
        '## Сборка',
        `CI: ${ciRun}`,
        `Образ BFF: \`docker pull ${imageRef}\``,
        '## Проверка архивов',
        [
            '```sh',
            'sha256sum -c SHA256SUMS',
            'gunzip -c bff-image.tar.gz | docker load',
            'mkdir dist && tar -xzf frontend-dist.tar.gz -C dist',
            '```',
        ].join('\n'),
        'Состав и происхождение — в `release.json`. Автоматические Source code (zip/tar.gz) — ' +
            'исходники, не сборка выпуска.',
    ].join('\n\n');
}

function safeDetail(error: unknown): string {
    if (error instanceof ReleaseError && validDetail(error.message)) return error.message;
    return unknownFailure;
}

class PublicationBaseError extends ReleaseError {
    constructor(
        readonly sha: string,
        error: unknown,
    ) {
        super(safeDetail(error));
    }
}

async function verifyPublicationBase(release: GitHubRelease, sha: string) {
    checkSha(sha);
    try {
        return await verifyRelease(release, sha);
    } catch (error) {
        throw new PublicationBaseError(sha, error);
    }
}

/** Ближайший first-parent предок с опубликованным Release и проверенным manifest. */
async function publicationBase(sha: string, repoDir: string): Promise<string | null> {
    const published = await findRelease(sha);
    if (published && !published.draft)
        return (await verifyPublicationBase(published, sha)).notification.base_sha;
    const git = Bun.spawnSync(['git', 'rev-list', '--first-parent', checkSha(sha)], {
        cwd: repoDir,
    });
    if (git.exitCode) throw new ReleaseError('Не удалось прочитать предков выпуска');
    const ancestors = git.stdout.toString().trim().split('\n').slice(1);
    const releases = new Map(
        (await listReleases())
            .filter((release) => !release.draft)
            .map((release) => [release.tag_name, release]),
    );
    for (const ancestor of ancestors) {
        const release = releases.get(tagOf(ancestor));
        if (release) {
            await verifyPublicationBase(release, ancestor);
            return ancestor;
        }
    }
    return null;
}

/** Готовит Summary и небольшие outputs для записи результата операции. */
export async function reportRelease(kind: string, sha: string, repoDir: string): Promise<void> {
    if (!['publish', 'deploy', 'rollback'].includes(kind))
        throw new ReleaseError('Неизвестный тип отчёта');
    checkSha(sha);
    let baseSha: string | null = null;
    let reportUrl: string | null = null;
    let report: ChangeReport;
    let stage: ReportDiagnostic['stage'] = 'base';
    let diagnostic: ReportDiagnostic | undefined;
    try {
        baseSha =
            kind === 'publish'
                ? await publicationBase(sha, repoDir)
                : process.env.RELEASE_BEFORE_SHA
                  ? checkSha(process.env.RELEASE_BEFORE_SHA)
                  : null;
        stage = 'range';
        const head = kind === 'rollback' ? baseSha : sha;
        const base = kind === 'rollback' ? sha : baseSha;
        report = head
            ? await readChangeReport(need('GITHUB_REPOSITORY'), base, head)
            : { baseSha: null, headSha: sha, prs: [], issues: [], complete: false };
        stage = 'summary';
        reportUrl = writeChangeSummary(report);
    } catch (error) {
        diagnostic = {
            stage,
            candidateSha: error instanceof PublicationBaseError ? error.sha : undefined,
            detail: stage === 'summary' ? summaryFailure : safeDetail(error),
        };
        console.warn(`::warning::${diagnosticLine(diagnostic)}. Состав выпуска недоступен`);
        report = {
            baseSha: kind === 'rollback' ? sha : baseSha,
            headSha: kind === 'rollback' && baseSha ? baseSha : sha,
            prs: [],
            issues: [],
            complete: false,
        };
        if (stage !== 'summary') {
            try {
                writeChangeSummary(report, diagnostic);
            } catch {
                console.warn('::warning::Не удалось записать неполный Summary');
            }
        }
    }
    if (process.env.RELEASE_REPORT_FILE) {
        const operation: OperationReport = { kind: kind as ReleaseKind, sha, report, diagnostic };
        writeFileSync(process.env.RELEASE_REPORT_FILE, JSON.stringify(operation));
    }
    output('report_base_sha', baseSha ?? '');
    output('report_url', reportUrl ?? '');
}
