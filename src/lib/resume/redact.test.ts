import { describe, expect, it } from 'vitest';
import { redactContact } from './redact';

describe('contact redaction', () => {
  it.each([
    'ada@example.test', '+1 (415) 555-0105', 'linkedin.com/in/example',
    'https://github.com/example', '42 Maple Street', 'Ada Lovelace',
  ])('removes %s from the header', (contact) => {
    const text = redactContact(`Resume\n${contact}\nSkills: TypeScript`);
    expect(text).not.toContain(contact);
    expect(text).toContain('Skills: TypeScript');
  });

  it('preserves text without contact details', () => {
    const text = 'Built a cache.\nMeasured read latency.';
    expect(redactContact(text)).toBe(text);
  });
});
