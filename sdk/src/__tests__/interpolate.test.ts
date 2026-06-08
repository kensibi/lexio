import { describe, test, expect } from '@jest/globals';
import { interpolate } from '../interpolate.js';
import { LexioVariableInterpolationError } from '../errors.js';
import type { VariableDefinition } from '../types.js';

const req = (name: string): VariableDefinition => ({ type: 'string', required: true, default_value: null });
const opt = (name: string, defaultVal?: string): VariableDefinition => ({
  type: 'string',
  required: false,
  default_value: defaultVal ?? null,
});

describe('interpolate', () => {
  test('replaces a single variable', () => {
    expect(interpolate('Hello {{name}}!', { name: 'Alice' }, null)).toBe('Hello Alice!');
  });

  test('replaces multiple variables', () => {
    const result = interpolate(
      '{{greeting}}, {{name}}! Plan: {{tier}}.',
      { greeting: 'Hi', name: 'Bob', tier: 'Pro' },
      null,
    );
    expect(result).toBe('Hi, Bob! Plan: Pro.');
  });

  test('leaves unknown variables in place when schema is null', () => {
    expect(interpolate('Hello {{name}} {{unknown}}!', { name: 'Alice' }, null)).toBe(
      'Hello Alice {{unknown}}!',
    );
  });

  test('uses default_value when variable not provided', () => {
    const schema = { tier: opt('tier', 'free') };
    expect(interpolate('Plan: {{tier}}', {}, schema)).toBe('Plan: free');
  });

  test('provided value takes precedence over default_value', () => {
    const schema = { tier: opt('tier', 'free') };
    expect(interpolate('Plan: {{tier}}', { tier: 'pro' }, schema)).toBe('Plan: pro');
  });

  test('throws LexioVariableInterpolationError for missing required variable', () => {
    const schema = { name: req('name') };
    expect(() => interpolate('Hello {{name}}', {}, schema)).toThrow(
      LexioVariableInterpolationError,
    );
  });

  test('includes all missing variable names in the error', () => {
    const schema = { name: req('name'), role: req('role') };
    try {
      interpolate('{{name}} {{role}}', {}, schema);
      fail('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(LexioVariableInterpolationError);
      const err = e as LexioVariableInterpolationError;
      expect(err.missingVariables).toContain('name');
      expect(err.missingVariables).toContain('role');
    }
  });

  test('does not throw when required variable has a default_value', () => {
    const schema = { tier: { type: 'string' as const, required: true, default_value: 'free' } };
    expect(interpolate('Plan: {{tier}}', {}, schema)).toBe('Plan: free');
  });

  test('handles empty variables with no schema', () => {
    expect(interpolate('static text', {}, null)).toBe('static text');
  });

  test('handles template with no placeholders', () => {
    expect(interpolate('No variables here.', { extra: 'ignored' }, null)).toBe(
      'No variables here.',
    );
  });
});
