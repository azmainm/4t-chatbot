import { CRM_SYSTEM_PROMPT } from './crm.system';

describe('CRM_SYSTEM_PROMPT', () => {
  it('asks for US English spelling', () => {
    expect(CRM_SYSTEM_PROMPT).toContain('US English spelling');
  });

  it('gives the date format', () => {
    expect(CRM_SYSTEM_PROMPT).toContain('"Monday, November 30, 2:30 PM"');
  });

  it("keeps the user's own words as written", () => {
    expect(CRM_SYSTEM_PROMPT).toMatch(
      /user's own words, names and saved text exactly as written/,
    );
  });
});
