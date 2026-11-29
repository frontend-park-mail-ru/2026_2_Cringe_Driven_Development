import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test';
import { updateReleaseBoard } from '../board.ts';
import { assetsOf, publishRelease, renderSums, sha256, tagOf, verifyRelease } from '../releases.ts';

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
    ADD_TO_PROJECT_PAT: token,
    GITHUB_RUN_ID: '1',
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

test.each([
    [307, false, 'http'],
    [308, true, 'http'],
    [null, false, 'network'],
    [503, false, 'http'],
] as const)(
    'загрузка %s: одна отправка и безопасная исходная причина',
    async (status, badReadback, category) => {
        const draft = { ...release, draft: true, assets: release.assets.slice(0, 3) };
        const manifest = JSON.parse(contents['release.json']);
        stubAssets(() => new Response(contents['release.json']));
        const fetchAssets = globalThis.fetch;
        let uploads = 0;
        let readbacks = 0;
        let cleanup = 0;
        globalThis.fetch = (async (input, init) => {
            const url = new URL(String(input));
            if (url.hostname === 'ghcr.io') {
                if (url.pathname === '/token') return Response.json({ token });
                if (url.pathname.includes('/manifests/'))
                    return Response.json({ config: { digest: manifest.image_id } });
                return Response.json({
                    config: { Labels: { 'org.opencontainers.image.revision': ancestorSha } },
                });
            }
            if (url.hostname === 'uploads.github.com') {
                uploads++;
                if (status === null) throw new Error(signedQueryMarker);
                if (init?.redirect !== 'manual') uploads++;
                return new Response(signedQueryMarker, {
                    status,
                    headers: {
                        location: 'https://storage.example/?sig=' + signedQueryMarker,
                        'x-github-request-id': requestId,
                    },
                });
            }
            if (url.pathname.endsWith('/releases')) return Response.json([draft]);
            if (url.pathname.endsWith('/releases/1')) {
                if (init?.method === 'PATCH') return Response.json(draft);
                readbacks++;
                if (badReadback) return new Response(token, { status: 404 });
                return Response.json({
                    ...draft,
                    assets: [{ ...draft.assets[2], id: 7, state: 'starter' }],
                });
            }
            if (init?.method === 'DELETE') {
                if (url.pathname.endsWith('/releases/assets/7')) {
                    cleanup++;
                    if (status === 503) return new Response(token, { status: 403 });
                }
                return new Response(null, { status: 204 });
            }
            return fetchAssets(input, init);
        }) as typeof fetch;
        const error = await publishRelease({
            sha: ancestorSha,
            imageRef: manifest.image_ref,
            body: '',
            notification: manifest.notification,
        }).then(
            () => '',
            (failure: Error) => failure.message,
        );
        expect({ uploads, readbacks, cleanup }).toEqual({
            uploads: 1,
            readbacks: 1,
            cleanup: badReadback ? 0 : 1,
        });
        expect(error).toContain('asset=release.json');
        expect(error).toContain('category=' + category);
        if (status !== null) {
            expect(error).toContain('status=' + status);
            expect(error).toContain('requestId=' + requestId);
        }
        expect([error, ...logs].join('\n')).not.toContain(signedQueryMarker);
        expect([error, ...logs].join('\n')).not.toContain(token);
        expect(delays).toEqual([]);
    },
);

test('неполная Issue видна по номеру без ID из переменных GraphQL', async () => {
    const boardRepo = 'Cringe-Driven-Development-Team/frontend';
    const prefix = '/repos/' + boardRepo;
    process.env.GITHUB_REPOSITORY = boardRepo;
    const baseSha = 'e'.repeat(40);
    const report = {
        baseSha,
        headSha: ancestorSha,
        complete: true,
        prs: [],
        issues: [{ id: signedQueryMarker, number: 42, title: '', repo: boardRepo, prNumbers: [] }],
    };
    const publication = JSON.stringify({
        ...JSON.parse(contents['release.json']),
        ci_run: run.replace(repo, boardRepo),
        publication_run: run.replace(repo, boardRepo),
        notification: { base_sha: baseSha, report_url: null, run_attempt: 1 },
    });
    const publicationSums = renderSums({ ...sums, 'release.json': sha256(publication) });
    const boardRelease = {
        ...release,
        assets: release.assets.map((asset) => {
            const content = asset.id === 3 ? publication : asset.id === 4 ? publicationSums : null;
            return content
                ? {
                      ...asset,
                      size: Buffer.byteLength(content),
                      digest: 'sha256:' + sha256(content),
                  }
                : asset;
        }),
    };
    const paths: string[] = [];
    globalThis.fetch = (async (input, init) => {
        const path = new URL(String(input)).pathname.replace(prefix, '');
        paths.push(path);
        if (path === '') return Response.json({ full_name: boardRepo, default_branch: 'main' });
        if (path.startsWith('/compare/')) {
            const sha = path.slice('/compare/'.length).split('...')[0];
            return Response.json({
                status: 'ahead',
                base_commit: { sha },
                merge_base_commit: { sha },
            });
        }
        if (path === '/branches/main') return Response.json({ commit: { sha: ancestorSha } });
        if (path.startsWith('/releases/tags/')) return Response.json(boardRelease);
        if (path.startsWith('/git/ref/tags/'))
            return Response.json({ object: { sha: ancestorSha, type: 'commit' } });
        if (path === '/releases/assets/4') return new Response(publicationSums);
        if (path === '/releases/assets/3') return new Response(publication);
        if (path === '/actions/runs/1')
            return Response.json({
                workflow_id: 12,
                path: '.github/workflows/ci.yml',
                event: 'push',
                head_branch: 'main',
                head_sha: ancestorSha,
                run_attempt: 1,
                repository: { full_name: boardRepo },
                head_repository: { full_name: boardRepo },
            });
        if (path === '/actions/workflows/ci.yml') return Response.json({ id: 12 });
        if (path === '/graphql') {
            const { query } = JSON.parse(String(init?.body));
            if (query.includes('query ReleaseProject'))
                return Response.json({
                    data: {
                        organization: {
                            projectV2: {
                                id: 'project',
                                viewerCanUpdate: true,
                                fields: {
                                    nodes: [
                                        {
                                            id: 'status',
                                            name: 'Status',
                                            options: [{ id: 'ready', name: 'Ready for release' }],
                                        },
                                    ],
                                    pageInfo: { hasNextPage: false },
                                },
                            },
                        },
                    },
                });
            if (query.includes('query BoardIssue')) return Response.json({ data: { node: null } });
        }
        throw new Error('Неожиданный запрос');
    }) as typeof fetch;
    const result = await updateReleaseBoard('publish', report);
    expect(result).toMatchObject({ changed: 0, skipped: 0 });
    expect(result.errors).toHaveLength(1);
    expect([...result.errors, ...logs].join('\n')).not.toContain(signedQueryMarker);
    expect(result.errors[0]).toContain('Issue #42');
    expect(paths.filter((path) => path === '/graphql')).toHaveLength(2);
    expect(delays).toEqual([]);
});
