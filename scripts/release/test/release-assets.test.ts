import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { assetsOf, renderSums, sha256, tagOf, verifyRelease } from '../releases.ts';

const ancestorSha = 'a'.repeat(40);
const signedQueryMarker = 'SIGNED-QUERY-SECRET';
const token = 'TOKEN-SECRET';
const repo = 'example/repo';
const run = 'https://github.com/example/repo/actions/runs/1';
const requestId = 'FE63:10B:AFE:BC1:67400000';
const contents = {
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
    }),
};
const sums = Object.fromEntries(
    Object.entries(contents).map(([name, value]) => [name, sha256(value)]),
);
const assets = { ...contents, SHA256SUMS: renderSums(sums) };
const release = {
    id: 1,
    tag_name: tagOf(ancestorSha),
    target_commitish: ancestorSha,
    draft: false,
    prerelease: false,
    immutable: true,
    html_url: 'https://github.com/example/repo/releases/1',
    upload_url: 'https://uploads.github.com/example/repo/releases/1/assets',
    assets: Object.entries(assets).map(([name, value], index) => ({
        id: index + 1,
        name,
        size: new TextEncoder().encode(value).length,
        state: 'uploaded',
        digest: 'sha256:' + sha256(value),
    })),
};

const originalFetch = globalThis.fetch;
const environment = {
    GITHUB_REPOSITORY: repo,
    GITHUB_TOKEN: token,
    GITHUB_API_URL: 'https://api.github.com',
    GITHUB_SERVER_URL: 'https://github.com',
};
const originalEnv = Object.keys(environment).map((name) => [name, process.env[name]] as const);
let delays: number[];
let logs: string[];
let sleep: ReturnType<typeof spyOn<typeof Bun, 'sleep'>>;
let warn: ReturnType<typeof spyOn<typeof console, 'warn'>>;

beforeEach(() => {
    Object.assign(process.env, environment);
    delays = [];
    logs = [];
    sleep = spyOn(Bun, 'sleep').mockImplementation(async (ms) => {
        delays.push(Number(ms));
    });
    warn = spyOn(console, 'warn').mockImplementation((...args) => logs.push(args.join(' ')));
});

afterEach(() => {
    globalThis.fetch = originalFetch;
    for (const [name, value] of originalEnv) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
    }
    sleep.mockRestore();
    warn.mockRestore();
});

function stubAssets(storage: (attempt: number) => Response, sumsBody = assets.SHA256SUMS) {
    const manifestRedirects: string[] = [];
    const storageRequests: Request[] = [];
    const apiSignals: (AbortSignal | null | undefined)[] = [];
    const storageSignals: (AbortSignal | null | undefined)[] = [];
    globalThis.fetch = (async (input, init) => {
        const req =
            input instanceof Request ? new Request(input, init) : new Request(String(input), init);
        const url = new URL(req.url);
        if (url.hostname === 'storage.example') {
            storageRequests.push(req);
            storageSignals.push(init?.signal);
            return storage(storageRequests.length);
        }
        const path = url.pathname.replace('/repos/example/repo', '');
        if (path === '/git/ref/tags/' + release.tag_name)
            return Response.json({ object: { sha: ancestorSha, type: 'commit' } });
        if (path === '/releases/assets/4') return new Response(sumsBody);
        if (path === '/releases/assets/3') {
            const location =
                'https://storage.example/?sig=' + signedQueryMarker + manifestRedirects.length;
            manifestRedirects.push(location);
            apiSignals.push(init?.signal);
            return Response.redirect(location, 302);
        }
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
        if (path === '/actions/workflows/ci.yml') return Response.json({ id: 12 });
        throw new Error('Неожиданный запрос');
    }) as typeof fetch;
    return { manifestRedirects, storageRequests, apiSignals, storageSignals };
}

test('при 503 в хранилище заново запрашивает подписанную ссылку без передачи токена', async () => {
    const { manifestRedirects, storageRequests, apiSignals, storageSignals } = stubAssets(
        (attempt) =>
            attempt === 1
                ? new Response(signedQueryMarker, { status: 503 })
                : new Response(assets['release.json']),
    );
    const manifest = await verifyRelease(release, ancestorSha);
    expect(manifest.sha).toBe(ancestorSha);
    expect(manifestRedirects).toHaveLength(2);
    expect(storageRequests.map((req) => req.url)).toEqual(manifestRedirects);
    expect(storageRequests.every((req) => !req.headers.has('authorization'))).toBe(true);
    expect(apiSignals).toEqual(storageSignals);
    expect(apiSignals[0]).not.toBe(apiSignals[1]);
    expect(delays).toEqual([1000]);
});

test('несовпадающий digest останавливает проверку без повторной отправки', async () => {
    const { manifestRedirects } = stubAssets(
        () =>
            new Response(assets['release.json'].replace(ancestorSha, 'd'.repeat(40)), {
                headers: { 'x-github-request-id': requestId },
            }),
    );
    const diagnostic = await verifyRelease(release, ancestorSha).then(
        () => '',
        (error: Error) => error.message,
    );
    expect(manifestRedirects).toHaveLength(1);
    expect(diagnostic).toContain(ancestorSha);
    expect(diagnostic).toContain('release.json');
    expect(diagnostic).toContain('integrity-digest');
    expect(diagnostic).toContain(requestId);
    expect(diagnostic + logs.join()).not.toContain(signedQueryMarker);
    expect(delays).toEqual([]);
});

test('обрыв тела 403 повторяет запрос с получением новой ссылки', async () => {
    const { manifestRedirects } = stubAssets((attempt) => {
        if (attempt === 2) return new Response(assets['release.json']);
        const stream = new ReadableStream({
            pull(controller) {
                controller.error(new Error(signedQueryMarker));
            },
        });
        return new Response(stream, { status: 403 });
    });
    expect((await verifyRelease(release, ancestorSha)).sha).toBe(ancestorSha);
    expect(manifestRedirects).toHaveLength(2);
    expect(delays).toEqual([1000]);
    expect(logs.join()).not.toContain(signedQueryMarker);
});

test('сохраняет статус и request ID после трёх сбоев в хранилище', async () => {
    const { manifestRedirects } = stubAssets(
        () =>
            new Response(signedQueryMarker, {
                status: 503,
                headers: { 'x-github-request-id': requestId },
            }),
    );
    const diagnostic = await verifyRelease(release, ancestorSha).then(
        () => '',
        (error: Error) => error.message,
    );
    expect(manifestRedirects).toHaveLength(3);
    expect(delays).toEqual([1000, 2000]);
    expect(diagnostic).toContain(ancestorSha);
    expect(diagnostic).toContain('release.json');
    expect(diagnostic).toContain('status=503');
    expect(diagnostic).toContain(requestId);
    expect(diagnostic + logs.join()).not.toContain(signedQueryMarker);
});

test('показывает нарушенное условие SHA256SUMS без содержимого файла', async () => {
    const malformedSums = signedQueryMarker + '\n';
    const { manifestRedirects } = stubAssets(
        () => new Response(assets['release.json']),
        malformedSums,
    );
    const candidate = {
        ...release,
        assets: release.assets.map((asset) =>
            asset.name === 'SHA256SUMS'
                ? {
                      ...asset,
                      size: malformedSums.length,
                      digest: 'sha256:' + sha256(malformedSums),
                  }
                : asset,
        ),
    };
    const diagnostic = await verifyRelease(candidate, ancestorSha).then(
        () => '',
        (error: Error) => error.message,
    );
    expect(diagnostic).toContain('SHA256SUMS: неверный формат');
    expect(diagnostic + logs.join()).not.toContain(signedQueryMarker);
    expect(manifestRedirects).toHaveLength(0);
    expect(delays).toEqual([]);
});
