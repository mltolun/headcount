import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CUSTOM_NEVER,
  blankCustomAgentDraft,
  customAgentBestPracticeWarnings,
  customAgentMatchesTemplate,
  templateNeverAdditions,
  validateCustomAgentDraft,
  withTemplateNever,
} from '@shared/agent-config';
import { AGENT_TEMPLATES, getAgentTemplate, templateDraft } from '@shared/agent-templates';
import { profileOf } from '@shared/agents';
import { SIGNAL_TYPES } from '@shared/catalog';

describe('starter templates', () => {
  it('has valid, unique templates for every department', () => {
    const ids = AGENT_TEMPLATES.map((template) => template.id);
    expect(new Set(ids).size).toBe(ids.length);
    const names = AGENT_TEMPLATES.map((template) => template.name.toLowerCase());
    expect(new Set(names).size).toBe(names.length);
    const departments = new Set(AGENT_TEMPLATES.map((template) => template.departmentId));
    expect([...departments].sort()).toEqual(['content', 'finance', 'research', 'sales', 'support']);
    for (const template of AGENT_TEMPLATES) {
      expect(template.role.length, template.id).toBeGreaterThanOrEqual(10);
      expect(template.never.length, template.id).toBeGreaterThanOrEqual(3);
      expect(template.guidancePlaceholder.length, template.id).toBeGreaterThan(10);
      expect(template.exampleInput.length, template.id).toBeGreaterThan(10);
      expect(
        template.reads.every((type) => SIGNAL_TYPES.includes(type)),
        template.id,
      ).toBe(true);
      expect(template.version, template.id).toBeGreaterThanOrEqual(1);
      expect(template.work.kind, template.id).toMatch(/event|schedule|manual/);
      expect(template.work.note.length, template.id).toBeGreaterThan(10);
      expect(template.checks.length, template.id).toBeGreaterThan(1);
      for (const check of template.checks) {
        expect(check.label, template.id).toBeTruthy();
        expect(check.input.length, template.id).toBeGreaterThan(5);
        expect(check.expect.length, template.id).toBeGreaterThan(10);
      }
    }
  });

  it('looks a template up and fills its draft while respecting read-only departments', () => {
    const template = getAgentTemplate('demand-tracker');
    expect(template).toBeDefined();
    expect(getAgentTemplate('missing')).toBeUndefined();
    expect(getAgentTemplate(null)).toBeUndefined();
    expect(
      templateDraft(template!, {
        gate_action: null,
      }),
    ).toMatchObject({
      departmentId: 'research',
      name: 'Demand tracker',
      gateMode: 'advisory',
      reads: ['ticket.created', 'question.received'],
      week: true,
      templateId: 'demand-tracker',
    });
    expect(templateDraft(template!, { gate_action: 'refund' }).gateMode).toBe('advisory');
    expect(templateDraft(getAgentTemplate('followup-writer')!, { gate_action: null }).gateMode).toBe('advisory');
    expect(templateDraft(getAgentTemplate('followup-writer')!, { gate_action: 'email' }).gateMode).toBe('screened');
  });
});

describe('custom agent drafts', () => {
  it('starts blank with safe defaults', () => {
    expect(blankCustomAgentDraft('support', { gate_action: 'refund' })).toMatchObject({
      departmentId: 'support',
      never: DEFAULT_CUSTOM_NEVER,
      gateMode: 'always',
      reads: [],
      week: false,
      templateId: null,
    });
    expect(blankCustomAgentDraft('research', { gate_action: null }).gateMode).toBe('advisory');
  });

  it('reports the limits the API enforces', () => {
    const draft = blankCustomAgentDraft('support', { gate_action: 'refund' });
    const issues = validateCustomAgentDraft(draft, { name: 'Support', gate_action: 'refund' });
    expect(issues).toEqual(
      expect.arrayContaining([
        'Name must be 2–60 characters.',
        'One-line job must be 3–120 characters.',
        'Role must be 10–2000 characters.',
      ]),
    );
    expect(
      validateCustomAgentDraft(
        { ...draft, name: 'Clerk', job: 'drafts replies', role: 'Draft a reply to the message.' },
        { name: 'Research', gate_action: null },
      ),
    ).toEqual(['Research is read-only, so the agent only prepares work for you.']);
  });

  it('suggests clearer roles without blocking valid templates', () => {
    const draft = blankCustomAgentDraft('support', { gate_action: 'refund' });
    expect(customAgentBestPracticeWarnings(draft)).toHaveLength(0);
    expect(
      customAgentBestPracticeWarnings({
        ...draft,
        role: 'Send the refund email to the customer.',
        never: 'Be careful.',
      }),
    ).toEqual(
      expect.arrayContaining([
        expect.stringContaining('only prepare work'),
        expect.stringContaining('concrete deliverable'),
        expect.stringContaining('must never promise'),
      ]),
    );
    expect(
      customAgentBestPracticeWarnings({
        ...draft,
        role: 'Draft a reply and never send it. Do not promise a refund that the notes do not mention.',
        never: DEFAULT_CUSTOM_NEVER,
      }),
    ).toEqual([]);
    for (const template of AGENT_TEMPLATES)
      expect(customAgentBestPracticeWarnings(templateDraft(template)), template.id).toEqual([]);
  });

  it('keeps a template contract when the owner changes the job, and lets limits be added but not weakened', () => {
    const template = getAgentTemplate('followup-writer')!;
    const dept = { id: 'sales', name: 'Sales', gate_action: 'offer' };
    const draft = templateDraft(template, dept);
    expect(validateCustomAgentDraft(draft, dept, template)).toEqual([]);
    expect(customAgentMatchesTemplate(draft, template, dept)).toBe(true);

    expect(validateCustomAgentDraft({ ...draft, gateMode: 'advisory' }, dept, template)).toEqual(
      expect.arrayContaining([expect.stringContaining('This template requires risky text')]),
    );
    expect(validateCustomAgentDraft({ ...draft, gateMode: 'always' }, dept, template)).toEqual([]);
    expect(validateCustomAgentDraft({ ...draft, reads: ['lead.added', 'question.received'] }, dept, template)).toEqual(
      expect.arrayContaining([expect.stringContaining('only reads the signals')]),
    );
    expect(validateCustomAgentDraft({ ...draft, reads: [] }, dept, template)).toEqual([]);
    expect(validateCustomAgentDraft({ ...draft, never: 'Be careful.' }, dept, template)).toEqual(
      expect.arrayContaining([expect.stringContaining('Keep the template limits')]),
    );

    const withExtra = { ...draft, never: withTemplateNever(template.never, 'Never mention competitors.') };
    expect(validateCustomAgentDraft(withExtra, dept, template)).toEqual([]);
    expect(templateNeverAdditions(withExtra.never, template)).toBe('Never mention competitors.');
    expect(customAgentMatchesTemplate(withExtra, template, dept)).toBe(false);
    expect(customAgentMatchesTemplate({ ...draft, role: 'Write a different draft.' }, template, dept)).toBe(false);
    expect(
      validateCustomAgentDraft({ ...draft, templateId: template.id, departmentId: 'support' }, dept, template),
    ).toEqual(expect.arrayContaining([expect.stringContaining('another department')]));
  });

  it('uses a template example as the custom agent input hint and guidance prompt', () => {
    const profile = profileOf({
      id: '__new_custom__',
      custom: true,
      role: 'Draft a short newsletter.',
      never: 'Invent quotes.',
      gate_mode: 'always',
      reads: ['question.received'],
      week: false,
      template_id: 'newsletter-writer',
    });
    expect(profile?.hint).toContain('This month customers asked');
    expect(profile?.ask).toContain('Who reads the newsletter');
    expect(profile?.role).toBe('Draft a short newsletter.');
    expect(profile?.reads).toEqual(['question.received']);
    expect(profile?.gate).toBe('always');
  });
});
