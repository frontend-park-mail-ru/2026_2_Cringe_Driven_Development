import { expect, test } from 'bun:test';

import { onlineConfReader } from '@cdd/schemas/onlineconf';

const isNull = (value: unknown): value is null => value === null;
const isString = (value: unknown): value is string => typeof value === 'string';

test('OnlineConf reads arbitrary names and distinguishes absence from false and null', () => {
    const reader = onlineConfReader({
        flags: { 'frontend.new_flag': false },
        configs: { 'frontend.new_config': null, 'frontend.new_array': ['value', 42] },
    });

    expect(reader.getFlag('frontend.new_flag')).toBe(false);
    expect(reader.getFlag('frontend.missing')).toBeUndefined();
    expect(reader.getFlag('constructor')).toBeUndefined();
    expect(reader.getConfig('frontend.new_config', isNull)).toBeNull();
    expect(reader.getConfig('frontend.missing', isNull)).toBeUndefined();
    expect(reader.getConfig('frontend.new_array', Array.isArray)).toEqual(['value', 42]);
    expect(() => reader.getConfig('frontend.new_array', isString)).toThrow(TypeError);
});
