import { expect, test } from 'bun:test';
import type { Cell } from '@api/bff';
import { codeSources, complete } from './complete';

/** Исходник с курсором на месте `|` */
const run = (code: string, others: string[] = []) => {
    const caret = code.indexOf('|');
    const source = code.replace('|', '');
    return complete([...others, source], others.length, caret);
};

test('встроенная функция по префиксу', () => {
    expect(run('pri|')).toEqual({ from: 0, to: 3, prefix: 'pri', items: ['print'] });
});

test('ключевое слово', () => expect(run('whi|')?.items).toEqual(['while']));

test('имя из другой ячейки', () => expect(run('res|', ['result = 1'])?.items).toEqual(['result']));

test('без дубликатов и по порядку', () =>
    expect(run('re|', ['result = 1', 'result = 2; reply = 3'])?.items).toEqual([
        'reply',
        'repr',
        'result',
        'return',
        'reversed',
    ]));

test('регистр учитывается', () => expect(run('Pri|')).toBeNull());

test('имя, равное префиксу, не предлагается', () => expect(run('print|')).toBeNull());

test('пустой префикс', () => {
    expect(run('x = |')).toBeNull();
    expect(run('|print')).toBeNull();
});

test('имена из строк и комментариев не собираются', () =>
    expect(run('sec|', ['s = "secret"', '# secretive'])).toBeNull());

test('в строке, комментарии и f-строке списка нет', () => {
    expect(run('s = "pri|"')).toBeNull();
    expect(run('print("pri|')).toBeNull();
    expect(run('"""\npri|')).toBeNull();
    expect(run('# pri|')).toBeNull();
    expect(run('f"{pri|}"')).toBeNull();
});

test('после точки списка нет', () => expect(run('obj.pri|')).toBeNull());

test('число — не идентификатор', () => expect(run('12|')).toBeNull());

test('имя с цифрами', () => expect(run('x|', ['x1 = 1'])?.items).toEqual(['x1']));

test('юникод', () => expect(run('пере|', ['переменная = 1'])?.items).toEqual(['переменная']));

test('курсор внутри имени: границы целиком, само слово не предлагается', () => {
    expect(run('a = prX|nt')).toBeNull();
    expect(run('a = pr|Xnt')).toEqual({
        from: 4,
        to: 9,
        prefix: 'pr',
        items: ['print', 'property'],
    });
});

test('имя текущей ячейки вне слова у курсора', () =>
    expect(run('total = 1\ntot|')?.items).toEqual(['total']));

test('удалённая ячейка не оставляет имён', () => {
    expect(run('res|', ['result = 1'])?.items).toEqual(['result']);
    expect(run('res|', [])).toBeNull();
});

test('кодовые ячейки: черновик вместо source, без Markdown и raw', () => {
    const cell = (id: string, kind: Cell['kind'], source: string) => ({ id, kind, source }) as Cell;
    const cells = [
        cell('a', 'code', 'a = 1'),
        cell('b', 'markdown', 'md'),
        cell('c', 'raw', 'r'),
        cell('d', 'code', 'd = 1'),
    ];
    expect(codeSources(cells, { d: 'draft = 1', b: 'md2' })).toEqual(['a = 1', 'draft = 1']);
});
