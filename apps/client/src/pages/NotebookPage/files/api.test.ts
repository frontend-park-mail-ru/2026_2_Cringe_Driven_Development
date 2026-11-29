import { expect, test } from 'bun:test';
import type { WorkspaceTransfer } from '@cdd/schemas/types';
import { CHUNK_BYTES, MAX_FILE_BYTES } from '@cdd/schemas/validate';
import { BffError } from '@api/bff';
import { isUnconfirmed, uploadWorkspaceFile } from './api';

function fixture(size: number) {
    const ranges: [number, number][] = [];
    // Проверяем смещения на 3 ГиБ без выделения 3 ГиБ памяти.
    const file = {
        size,
        slice: (start: number, end: number) => {
            ranges.push([start, end]);
            return new Blob(['chunk']);
        },
    } as File;
    const initial: WorkspaceTransfer = {
        transfer_id: 'transfer',
        state: 'active',
        offset: 0,
        size_bytes: size,
        direction: 'upload',
        path: 'archive.zip',
    };
    const sent: number[] = [];
    const finalised: string[] = [];
    const transport: Parameters<typeof uploadWorkspaceFile>[0] = {
        beginUpload: async () => initial,
        chunk: async (id: string, offset: number) => {
            expect(id).toBe(initial.transfer_id);
            sent.push(offset);
            return { ...initial, offset: Math.min(size, offset + CHUNK_BYTES) };
        },
        commit: async () => {
            finalised.push('commit');
            return { ...initial, offset: size, state: 'completed' as const };
        },
        cancel: async () => {
            finalised.push('cancel');
            return { ...initial, state: 'cancelled' as const };
        },
    };
    return { file, transport, files: transport, ranges, sent, finalised, initial };
}

test('3 ГиБ проходят с точными смещениями по обе стороны 2 ГиБ', async () => {
    const { file, files, ranges, sent, finalised } = fixture(MAX_FILE_BYTES);
    const progress: number[] = [];
    await uploadWorkspaceFile(files, file, 'archive.zip', new AbortController().signal, (offset) =>
        progress.push(offset),
    );

    expect(ranges).toHaveLength(3072);
    expect(ranges.slice(2047, 2049)).toEqual([
        [2_146_435_072, 2_147_483_648],
        [2_147_483_648, 2_148_532_224],
    ]);
    expect(sent).toEqual(Array.from({ length: 3072 }, (_, index) => index * CHUNK_BYTES));
    expect(progress.at(-1)).toBe(MAX_FILE_BYTES);
    expect(finalised).toEqual(['commit']);
});

test('повтор после потери ответа сохраняет смещение и ту же часть файла', async () => {
    const { file, files, transport, sent, ranges } = fixture(CHUNK_BYTES + 1);
    const original = transport.chunk;
    let first = true;
    transport.chunk = async (id, offset, chunk, signal) => {
        if (first) {
            first = false;
            sent.push(offset);
            throw new BffError('network', 'Ответ потерян');
        }
        return original(id, offset, chunk, signal);
    };
    await uploadWorkspaceFile(files, file, 'archive.zip', new AbortController().signal, () => {});
    expect(sent).toEqual([0, 0, CHUNK_BYTES]);
    expect(ranges).toEqual([
        [0, CHUNK_BYTES],
        [CHUNK_BYTES, CHUNK_BYTES + 1],
    ]);
});

test('некорректное подтверждение приводит к отмене без коммита', async () => {
    const { file, files, transport, finalised } = fixture(CHUNK_BYTES);
    const original = transport.chunk;
    transport.chunk = async (id, offset, chunk, signal) => ({
        ...(await original(id, offset, chunk, signal)),
        offset,
    });
    await expect(
        uploadWorkspaceFile(files, file, 'archive.zip', new AbortController().signal, () => {}),
    ).rejects.toThrow('неверное смещение');
    expect(finalised).toEqual(['cancel']);
});

test('пустой файл завершается без отправки части', async () => {
    const { file, files, sent, finalised } = fixture(0);
    await uploadWorkspaceFile(files, file, 'empty', new AbortController().signal, () => {});
    expect(sent).toHaveLength(0);
    expect(finalised).toEqual(['commit']);
});

test('отмена до ответа upload_begin освобождает передачу без отправки частей', async () => {
    const { file, files, initial, sent, finalised } = fixture(CHUNK_BYTES);
    const response = Promise.withResolvers<WorkspaceTransfer>();
    const controller = new AbortController();
    files.beginUpload = async (_path, _size, _operationId, signal) => {
        const result = await response.promise;
        signal.throwIfAborted();
        return result;
    };

    const upload = uploadWorkspaceFile(files, file, 'archive.zip', controller.signal, () => {});
    controller.abort();
    expect(finalised).toEqual([]);
    response.resolve(initial);

    await expect(upload).rejects.toMatchObject({ name: 'AbortError' });
    expect(sent).toEqual([]);
    expect(finalised).toEqual(['cancel']);
});

test('отмена после потерянных ответов повторяет upload_begin с тем же ID', async () => {
    const { file, files, initial, sent, finalised } = fixture(CHUNK_BYTES);
    const controller = new AbortController();
    const operations: string[] = [];
    const firstResponse = Promise.withResolvers<WorkspaceTransfer>();
    files.beginUpload = async (_path, _size, operationId) => {
        operations.push(operationId);
        if (operations.length === 1) return firstResponse.promise;
        if (operations.length === 2) throw new BffError('network', 'Ответ снова потерян');
        return initial;
    };

    const upload = uploadWorkspaceFile(files, file, 'archive.zip', controller.signal, () => {});
    controller.abort();
    firstResponse.reject(new BffError('network', 'Ответ потерян'));

    await expect(upload).rejects.toMatchObject({ name: 'AbortError' });
    expect(operations).toHaveLength(3);
    expect(new Set(operations).size).toBe(1);
    expect(sent).toEqual([]);
    expect(finalised).toEqual(['cancel']);
});

test('явный operation_outcome_unknown позволяет начать скачивание с новым ID', () => {
    expect(isUnconfirmed(new BffError('network', 'Ответ потерян'))).toBe(true);
    expect(
        isUnconfirmed(
            new BffError('http', 'Агент сообщил неизвестный результат', {
                status: 409,
                appCode: 'operation_outcome_unknown',
            }),
        ),
    ).toBe(false);
});
