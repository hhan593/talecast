import { describe, expect, it } from 'vitest';

import { prosodyLabelFromJson, prosodyLevel } from './prosody';

describe('prosody（issue #250）', () => {
  it('合法档位直接返回', () => {
    expect(prosodyLevel('{"rate":"+20%"}', 'rate')).toBe('+20%');
    expect(prosodyLevel('{"volume":"-20%"}', 'volume')).toBe('-20%');
    expect(prosodyLevel('{"rate":"+0%"}', 'rate')).toBe('+0%');
  });

  it('缺失/空串/坏 JSON 都回落默认档，不抛异常', () => {
    expect(prosodyLevel('', 'rate')).toBe('+0%');
    expect(prosodyLevel('not-json', 'rate')).toBe('+0%');
    expect(prosodyLevel('{"rate":', 'volume')).toBe('+0%');
    expect(prosodyLevel('{}', 'volume')).toBe('+0%');
    expect(prosodyLevel('{"rate":"+10%"}', 'rate')).toBe('+0%');
  });

  it('非字符串值不当作档位', () => {
    expect(prosodyLevel('{"rate":123}', 'rate')).toBe('+0%');
    expect(prosodyLevel('{"volume":null}', 'volume')).toBe('+0%');
    expect(prosodyLevel('{"volume":{}}', 'volume')).toBe('+0%');
  });

  it('文案映射：语速三档与音量三档', () => {
    const t = (key: string) => key;
    expect(prosodyLabelFromJson('{"rate":"-20%"}', 'rate', t as never)).toBe('characters.rateSlow');
    expect(prosodyLabelFromJson('{"rate":"+0%"}', 'rate', t as never)).toBe('characters.rateNormal');
    expect(prosodyLabelFromJson('{"rate":"+20%"}', 'rate', t as never)).toBe('characters.rateFast');
    expect(prosodyLabelFromJson('{"volume":"-20%"}', 'volume', t as never)).toBe('characters.volumeSoft');
    expect(prosodyLabelFromJson('{"volume":"+0%"}', 'volume', t as never)).toBe('characters.volumeNormal');
    expect(prosodyLabelFromJson('{"volume":"+20%"}', 'volume', t as never)).toBe('characters.volumeLoud');
    expect(prosodyLabelFromJson('not-json', 'rate', t as never)).toBe('characters.rateNormal');
    expect(prosodyLabelFromJson('not-json', 'volume', t as never)).toBe('characters.volumeNormal');
  });
});
