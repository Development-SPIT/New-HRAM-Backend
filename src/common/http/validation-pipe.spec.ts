import { BadRequestException } from '@nestjs/common';
import { IsBoolean, IsString } from 'class-validator';
import {
  createGlobalValidationPipe,
  resolveValidationPipeMode,
} from './validation-pipe';

class SampleDto {
  @IsString()
  name: string;

  @IsBoolean()
  active: boolean;
}

const bodyMeta = { type: 'body' as const, metatype: SampleDto };

describe('createGlobalValidationPipe', () => {
  it('defaults to log; off has to be asked for', () => {
    expect(resolveValidationPipeMode({})).toBe('log');
    expect(resolveValidationPipeMode({ VALIDATION_PIPE_MODE: 'banana' })).toBe('log');
    expect(createGlobalValidationPipe({ VALIDATION_PIPE_MODE: 'off' })).toBeUndefined();
  });

  it('mode log: returns original payload unchanged without throwing', async () => {
    const pipe = createGlobalValidationPipe({ VALIDATION_PIPE_MODE: 'log' })!;
    const input = { name: 'ok', active: 'false', extraField: 'kept' };
    const result = await pipe.transform(input, bodyMeta);
    expect(result).toBe(input);
    expect((result as any).extraField).toBe('kept');
  });

  it('mode whitelist: strips extra fields and does NOT implicitly convert "false" to true', async () => {
    const pipe = createGlobalValidationPipe({ VALIDATION_PIPE_MODE: 'whitelist' })!;
    const ok = await pipe.transform({ name: 'ok', active: false, extra: 1 }, bodyMeta);
    expect(ok).toEqual({ name: 'ok', active: false });
    expect((ok as any).extra).toBeUndefined();

    await expect(
      pipe.transform({ name: 'ok', active: 'false' }, bodyMeta),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('mode enforce: rejects unknown fields with BadRequestException', async () => {
    const pipe = createGlobalValidationPipe({ VALIDATION_PIPE_MODE: 'enforce' })!;
    await expect(
      pipe.transform({ name: 'ok', active: true, extra: 'nope' }, bodyMeta),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('modes whitelist and enforce do NOT coerce @Param/@Query primitives (transform: false)', async () => {
    for (const mode of ['whitelist', 'enforce'] as const) {
      const pipe = createGlobalValidationPipe({ VALIDATION_PIPE_MODE: mode })!;
      expect(
        await pipe.transform('5', { type: 'param', metatype: Number, data: 'id' }),
      ).toBe('5');
      expect(
        await pipe.transform('abc', { type: 'param', metatype: Number, data: 'id' }),
      ).toBe('abc');
      expect(
        await pipe.transform('false', { type: 'query', metatype: Boolean, data: 'active' }),
      ).toBe('false');
    }
  });
});
