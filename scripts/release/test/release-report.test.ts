import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assetsOf, renderSums, sha256, tagOf } from '../releases.ts';
import { reportRelease } from '../report.ts';

const repo = 'Cringe-Driven-Development-Team/frontend';
const testToken = 'TOKEN-SECRET';
const run = `https://github.com/${repo}/actions/runs/1`;
const lastRequestId = 'FE63:10B:AFE:BC1:67400000';
const entry = join(import.meta.dir, '../index.ts');
const originalFetch = globalThis.fetch;
const originalEnv = { ...process.env };
let temp: string;
let ancestorSha: string;
let sideSha: string;
let sha: string;
let logs: string[];
let delays: number[];
let sleep: ReturnType<typeof spyOn<typeof Bun, 'sleep'>>;
let warn: ReturnType<typeof spyOn<typeof console, 'warn'>>;

function git(...args: string[]): string {
    const result = Bun.spawnSync(['git', ...args], { cwd: temp, stderr: 'pipe' });
    if (result.exitCode !== 0) throw new Error(result.stderr.toString());
    return result.stdout.toString().trim();
}

beforeEach(() => {
    temp = mkdtempSync(join(tmpdir(), 'release-report-'));
    git('init');
    git('config', 'user.name', 'Test');
    git('config', 'user.email', 'test@example.com');
    git('commit', '--allow-empty', '-m', 'base');
    ancestorSha = git('rev-parse', 'HEAD');
    const tree = git('rev-parse', 'HEAD^{tree}');
    sideSha = git('commit-tree', tree, '-p', ancestorSha, '-m', 'side');
    sha = git('commit-tree', tree, '-p', ancestorSha, '-p', sideSha, '-m', 'merge');
    Object.assign(process.env, {
        GITHUB_REPOSITORY: repo,
        GITHUB_TOKEN: testToken,
        GITHUB_API_URL: 'https://api.github.com',
        GITHUB_SERVER_URL: 'https://github.com',
        GITHUB_RUN_ID: '1',
        GITHUB_OUTPUT: join(temp, 'output'),
        GITHUB_STEP_SUMMARY: join(temp, 'summary'),
        RELEASE_REPORT_FILE: join(temp, 'report.json'),
    });
    logs = [];
    delays = [];
    sleep = spyOn(Bun, 'sleep').mockImplementation(async (ms) => {
        delays.push(Number(ms));
    });
    warn = spyOn(console, 'warn').mockImplementation((...args) => logs.push(args.join(' ')));
});

afterEach(() => {
    globalThis.fetch = originalFetch;
    for (const name of Object.keys(process.env))
        if (!(name in originalEnv)) delete process.env[name];
    Object.assign(process.env, originalEnv);
    sleep.mockRestore();
    warn.mockRestore();
    rmSync(temp, { recursive: true, force: true });
});

function stubGitHub(
    failures: number,
    {
        workflowId = 12,
        hasAncestor = true,
        compareFails = false,
        badManifest = false,
        badCommit = false,
    } = {},
) {
    const files = {
        'frontend-dist.tar.gz': 'dist',
        'bff-image.tar.gz': 'image',
        'release.json': JSON.stringify({
            sha: ancestorSha,
            image_ref: 'ghcr.io/cringe-driven-development-team/bff@sha256:' + 'b'.repeat(64),
            image_id: 'sha256:' + 'c'.repeat(64),
            assets: assetsOf(ancestorSha),
            ci_run: run,
            ci_run_attempt: 1,
            publication_run: run,
            notification: { base_sha: null, report_url: null, run_attempt: 1 },
            ...(badManifest ? { [testToken]: true } : {}),
        }),
    };
    const sums = renderSums(
        Object.fromEntries(Object.entries(files).map(([name, value]) => [name, sha256(value)])),
    );
    const assets = Object.entries({ ...files, SHA256SUMS: sums }).map(([name, value], index) => ({
        id: index + 1,
        name,
        size: new TextEncoder().encode(value).length,
        state: 'uploaded',
        digest: 'sha256:' + sha256(value),
    }));
    const calls: string[] = [];
    let downloads = 0;
    globalThis.fetch = (async (input) => {
        const url = new URL(String(input));
        const path = url.pathname.replace(`/repos/${repo}`, '');
        calls.push(path);
        if (path === '/releases')
            return Response.json(
                hasAncestor
                    ? [
                          {
                              tag_name: tagOf(ancestorSha),
                              immutable: true,
                              assets,
                          },
                          { tag_name: tagOf(sideSha), immutable: true, assets },
                      ]
                    : [],
            );
        if (path === '/git/ref/tags/' + tagOf(ancestorSha))
            return Response.json({ object: { sha: ancestorSha, type: 'commit' } });
        if (path === '/releases/assets/4') return new Response(sums);
        if (path === '/releases/assets/3')
            return ++downloads <= failures
                ? new Response(testToken, {
                      status: 503,
                      headers: { 'x-github-request-id': lastRequestId },
                  })
                : new Response(files['release.json']);
        if (path === '/actions/runs/1')
            return Response.json({
                workflow_id: 12,
                path: '.github/workflows/ci.yml',
                event: 'push',
                head_branch: 'main',
                head_sha: ancestorSha,
                run_attempt: 1,
                repository: { full_name: repo },
                head_repository: { full_name: repo },
            });
        if (path === '/actions/workflows/ci.yml') return Response.json({ id: workflowId });
        if (path === `/compare/${ancestorSha}...${sha}`)
            return compareFails
                ? new Response(testToken, {
                      status: 403,
                      headers: { 'x-github-request-id': lastRequestId },
                  })
                : Response.json({
                      total_commits: 1,
                      commits: [{ sha: badCommit ? testToken : sha }],
                  });
        if (path === `/commits/${sha}/pulls`) return Response.json([]);
        throw new Error('Неожиданный запрос');
    }) as typeof fetch;
    return calls;
}

function summary() {
    return readFileSync(join(temp, 'summary'), 'utf8');
}

function localReport() {
    return JSON.parse(readFileSync(join(temp, 'report.json'), 'utf8'));
}

function board(path = join(temp, 'board-summary')) {
    const result = Bun.spawnSync([process.execPath, entry, 'board', 'publish', sha], {
        cwd: temp,
        env: { ...process.env, GITHUB_STEP_SUMMARY: path },
        stderr: 'pipe',
        stdout: 'pipe',
    });
    expect(result.exitCode).toBe(1);
    return result.stderr.toString() + (path === temp ? '' : readFileSync(path, 'utf8'));
}

test('сбой 503 восстанавливается до подготовки диапазона первой родительской ветки', async () => {
    const calls = stubGitHub(1);
    await reportRelease('publish', sha, temp);
    expect(localReport().report).toMatchObject({
        complete: true,
        baseSha: ancestorSha,
        headSha: sha,
    });
    expect(calls.filter((path) => path === '/releases/assets/3')).toHaveLength(2);
    expect(calls).toContain(`/compare/${ancestorSha}...${sha}`);
    expect(calls).not.toContain('/git/ref/tags/' + tagOf(sideSha));
    expect(delays).toEqual([1000]);
    expect(summary()).toContain('Сравнение версий');
    expect(summary()).not.toContain('опубликован');
});

test('последний отказ передаётся через файл в Summary отдельного шага board', async () => {
    const calls = stubGitHub(3);
    await reportRelease('publish', sha, temp);
    expect(calls.filter((path) => path === '/releases/assets/3')).toHaveLength(3);
    expect(delays).toEqual([1000, 2000]);
    expect(localReport().report.complete).toBe(false);
    const boardError = board();
    for (const diagnostic of [summary(), boardError]) {
        expect(diagnostic).toContain('release.json');
        expect(diagnostic).toContain(lastRequestId);
        expect(diagnostic).toContain(ancestorSha);
        expect(diagnostic).toContain('карточки не обновлены');
        expect(diagnostic).not.toContain(testToken);
    }
});

test('показывает нарушенное условие workflow ID в исходном и следующем шагах', async () => {
    stubGitHub(0, { workflowId: 17 });
    await reportRelease('publish', sha, temp);
    expect(summary()).toContain('Недоверенный workflow ID run 1');
    expect(board()).toContain('Недоверенный workflow ID run 1');
});

test('старый неполный отчёт читается без произвольной диагностики', () => {
    const operation = {
        kind: 'publish',
        sha,
        report: { baseSha: null, headSha: sha, prs: [], issues: [], complete: false },
    };
    writeFileSync(join(temp, 'report.json'), JSON.stringify(operation));
    expect(board()).toContain('карточки не обновлены');
    writeFileSync(
        join(temp, 'report.json'),
        JSON.stringify({
            ...operation,
            diagnostic: { stage: 'base', candidateSha: ancestorSha, detail: testToken },
        }),
    );
    expect(board()).not.toContain(testToken);
    writeFileSync(join(temp, 'report.json'), `"${testToken}" invalid`);
    expect(board()).not.toContain(testToken);
});

test('локальная ошибка записи Summary сохраняет первичную причину', async () => {
    stubGitHub(3);
    process.env.GITHUB_STEP_SUMMARY = temp;
    await reportRelease('publish', sha, temp);
    expect(logs.join('\n')).toContain('Не удалось записать');
    expect(logs.join('\n')).toContain(lastRequestId);
    expect(board()).toContain(lastRequestId);
    expect(board(temp)).toContain(lastRequestId);
});

test('отличает отсутствие опубликованного предка от ошибки сравнения', async () => {
    stubGitHub(0, { hasAncestor: false });
    await reportRelease('publish', sha, temp);
    expect(localReport().diagnostic).toBeUndefined();
    expect(summary()).toContain('База выпуска отсутствует');
    expect(summary()).not.toContain('decision=stop');

    rmSync(join(temp, 'summary'));
    const calls = stubGitHub(0, { compareFails: true });
    await reportRelease('publish', sha, temp);
    expect(localReport().report).toMatchObject({ complete: false, baseSha: ancestorSha });
    expect(calls.filter((path) => path.startsWith('/compare/'))).toHaveLength(1);
    for (const diagnostic of [summary(), board()]) {
        expect(diagnostic).toContain('Построение диапазона изменений');
        expect(diagnostic).toContain(lastRequestId);
        expect(diagnostic).not.toContain(testToken);
        expect(diagnostic).not.toContain('База выпуска отсутствует');
    }
});

test('сбой записи после полного сравнения виден в локальном отчёте', async () => {
    stubGitHub(0);
    process.env.GITHUB_STEP_SUMMARY = temp;
    await reportRelease('publish', sha, temp);
    expect(localReport().report).toMatchObject({ complete: false, baseSha: ancestorSha });
    expect(board()).toContain('Запись Summary: Не удалось записать Summary');
});

test('register продолжает проверку выпуска с неполным отчётом', async () => {
    stubGitHub(3);
    await reportRelease('publish', sha, temp);
    const preload = join(temp, 'register-fixture.ts');
    writeFileSync(
        preload,
        `globalThis.fetch = async (input) => {
            const url = new URL(String(input));
            if (url.hostname === 'ghcr.io') {
                if (url.pathname === '/token') return Response.json({ token: 'fixture' });
                if (url.pathname.includes('/manifests/'))
                    return Response.json({ config: { digest: 'sha256:${'c'.repeat(64)}' } });
                if (url.pathname.includes('/blobs/'))
                    return Response.json({
                        config: { Labels: { 'org.opencontainers.image.revision': '${sha}' } },
                    });
            }
            if (url.hostname === 'api.github.com' && url.pathname.endsWith('/releases'))
                return new Response('${testToken}', {
                    status: 403,
                    headers: { 'x-github-request-id': 'ABCD:1234' },
                });
            throw new Error('Неожиданный запрос');
        };`,
    );
    const result = Bun.spawnSync(
        [
            process.execPath,
            '--preload',
            preload,
            entry,
            'register',
            sha,
            'ghcr.io/cringe-driven-development-team/bff@sha256:' + 'b'.repeat(64),
        ],
        {
            cwd: temp,
            env: { ...process.env, GITHUB_RUN_ATTEMPT: '1', RELEASE_REPORT_URL: '' },
            stderr: 'pipe',
            stdout: 'pipe',
        },
    );
    const output = result.stderr.toString() + result.stdout.toString();
    expect(result.exitCode).toBe(1);
    expect(output).toContain('operation=GET-releases');
    expect(output).toContain('requestId=ABCD:1234');
    expect(output).not.toContain(lastRequestId);
    expect(output).not.toContain('уже опубликован');
    expect(output).not.toContain(testToken);
});

test('передаёт ошибку набора полей release.json без имени лишнего поля', async () => {
    stubGitHub(0, { badManifest: true });
    await reportRelease('publish', sha, temp);
    for (const diagnostic of [summary(), board()]) {
        expect(diagnostic).toContain('release.json: ожидаются ровно поля');
        expect(diagnostic).toContain(ancestorSha);
        expect(diagnostic).not.toContain(testToken);
    }
});

test('передаёт ошибку SHA коммита Git compare без исходного значения', async () => {
    const calls = stubGitHub(0, { badCommit: true });
    await reportRelease('publish', sha, temp);
    expect(calls.filter((path) => path.startsWith('/compare/'))).toHaveLength(1);
    expect(calls).not.toContain(`/commits/${testToken}/pulls`);
    for (const diagnostic of [summary(), board()]) {
        expect(diagnostic).toContain('Некорректный SHA коммита в диапазоне отчёта');
        expect(diagnostic).not.toContain(testToken);
    }
});

test('board выводит причину неверного SHA ветки в CLI и Summary без значения из GitHub', () => {
    writeFileSync(
        join(temp, 'report.json'),
        JSON.stringify({
            kind: 'publish',
            sha,
            report: { baseSha: ancestorSha, headSha: sha, prs: [], issues: [], complete: true },
        }),
    );
    const preload = join(temp, 'github.ts');
    writeFileSync(
        preload,
        `globalThis.fetch = async (input) => {
            const repo = ${JSON.stringify(repo)};
            const path = new URL(String(input)).pathname.replace('/repos/' + repo, '');
            console.log(path);
            if (path === '') return Response.json({ full_name: repo, default_branch: 'main' });
            if (path === '/branches/main')
                return Response.json({ commit: { sha: ${JSON.stringify(testToken)} } });
            if (path === '/compare/${ancestorSha}...${sha}')
                return Response.json({
                    status: 'ahead',
                    base_commit: { sha: '${ancestorSha}' },
                    merge_base_commit: { sha: '${ancestorSha}' },
                });
            throw new Error('Неожиданный запрос');
        };`,
    );
    const result = Bun.spawnSync(
        [process.execPath, '--preload', preload, entry, 'board', 'publish', sha],
        { cwd: temp, env: process.env, stderr: 'pipe', stdout: 'pipe' },
    );
    expect(result.exitCode).toBe(1);
    expect(result.stdout.toString().trim().split('\n')).toEqual([
        `/compare/${ancestorSha}...${sha}`,
        '/branches/main',
    ]);
    for (const diagnostic of [result.stderr.toString(), summary()]) {
        expect(diagnostic).not.toContain(testToken);
        expect(diagnostic).toContain('Некорректный SHA default branch');
        expect(diagnostic).toContain('Изменено: 0; пропущено: 0');
    }
});
