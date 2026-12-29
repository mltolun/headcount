import { Check, Sparkles } from 'lucide-react';
import {
  blankCustomAgentDraft,
  customAgentBestPracticeWarnings,
  customAgentMatchesTemplate,
  templateGateFloor,
  templateNeverAdditions,
  validateCustomAgentDraft,
  withTemplateNever,
  type CustomAgentDraft,
} from '@shared/agent-config';
import { AGENT_TEMPLATES, getAgentTemplate, templateDraft, type AgentTemplate } from '@shared/agent-templates';
import { SIGNAL_TYPES } from '@shared/catalog';
import type { OrgResponse } from '@shared/types';
import { eventTypeLabel } from '../labels';
import { DeptChip } from './ui';

const GATE_LABEL = {
  always: 'Every run waits for you',
  screened: 'Holds risky text',
  advisory: 'Spot checks only',
} as const;

interface AgentConfigFieldsProps {
  org: OrgResponse;
  draft: CustomAgentDraft;
  onChange: (draft: CustomAgentDraft) => void;
  idPrefix: string;
  /** Defaults to every starter template. Pass a filtered list to match the chosen department. */
  templates?: AgentTemplate[];
  showDepartment?: boolean;
}

/**
 * The one custom-agent form, shared by Organization and Connect. Templates fill best-practice defaults, and the
 * same limits and warnings apply wherever an agent is configured.
 */
export function AgentConfigFields({
  org,
  draft,
  onChange,
  idPrefix,
  templates = AGENT_TEMPLATES,
  showDepartment = true,
}: AgentConfigFieldsProps) {
  const department = org.departments.find((d) => d.id === draft.departmentId);
  const activeTemplate = getAgentTemplate(draft.templateId);
  const issues = validateCustomAgentDraft(draft, department, activeTemplate);
  const warnings = customAgentBestPracticeWarnings(draft);
  const deptName = (id: string) => org.departments.find((d) => d.id === id)?.name ?? id;
  const matchesTemplate = customAgentMatchesTemplate(draft, activeTemplate, department);
  const gateFloor = activeTemplate ? templateGateFloor(activeTemplate, department) : null;
  const gateOrder = { advisory: 0, screened: 1, always: 2 } as const;

  function applyTemplate(template: AgentTemplate) {
    const target = org.departments.find((d) => d.id === template.departmentId);
    onChange(templateDraft(template, target));
  }

  function changeDepartment(id: string) {
    const next = org.departments.find((d) => d.id === id);
    const template = getAgentTemplate(draft.templateId);
    onChange({
      ...draft,
      departmentId: id,
      templateId: template && template.departmentId === id ? draft.templateId : null,
      gateMode: next?.gate_action ? (draft.gateMode === 'advisory' ? 'always' : draft.gateMode) : 'advisory',
    });
  }

  const showIssues = issues.length > 0 && Boolean(draft.name.trim() || draft.job.trim() || draft.role.trim());

  return (
    <div className="agent-config-fields">
      {templates.length ? (
        <div className="template-picker">
          <h3 className="section-label">Start from a template</h3>
          <p className="field-hint">
            Templates follow the same best practices as built-in agents: one clear job, explicit limits, a safe approval
            default, and only the signals the work needs. Change anything before continuing.
          </p>
          <div className="template-grid" role="group" aria-label="Starter templates">
            <button
              type="button"
              className={`template-card ${draft.templateId ? '' : 'active'}`}
              aria-pressed={!draft.templateId}
              onClick={() => onChange(blankCustomAgentDraft(draft.departmentId, department))}
            >
              <span className="template-card-title">Start blank</span>
              <span className="template-card-summary">
                Set one job and its limits yourself, with the department gate still applied.
              </span>
              <span className="template-card-meta">
                <DeptChip id={draft.departmentId} name={deptName(draft.departmentId)} short />
                <span>No template contract</span>
              </span>
            </button>
            {templates.map((template) => {
              const selected = draft.templateId === template.id;
              return (
                <button
                  key={template.id}
                  type="button"
                  className={`template-card ${selected ? 'active' : ''}`}
                  aria-pressed={selected}
                  onClick={() => applyTemplate(template)}
                >
                  <span className="template-card-title">
                    <Sparkles size={11} aria-hidden="true" /> {template.label}
                  </span>
                  <span className="template-card-summary">{template.summary}</span>
                  <span className="template-card-meta">
                    <DeptChip id={template.departmentId} name={deptName(template.departmentId)} short />
                    <span>{GATE_LABEL[template.gateMode]}</span>
                  </span>
                </button>
              );
            })}
          </div>
          {activeTemplate ? (
            <div className="callout template-details">
              <strong>
                {activeTemplate.label} template {matchesTemplate ? 'applied' : 'modified'}.
              </strong>{' '}
              {activeTemplate.summary}
              <div className="template-details-line">
                <strong>Best for:</strong> {activeTemplate.bestFor}
              </div>
              <div className="template-details-line">
                <strong>Suggested work:</strong> {activeTemplate.work.note}
              </div>
              <div className="template-details-line">
                <strong>Example input:</strong> {activeTemplate.exampleInput}
              </div>
              {!matchesTemplate ? (
                <div className="template-details-line">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => onChange(templateDraft(activeTemplate, department))}
                  >
                    Reset to template
                  </button>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="callout template-details">
              <strong>Starting blank.</strong> Give it one job, say what it must never do, and choose only the signals
              it needs.
            </div>
          )}
        </div>
      ) : null}

      {showDepartment ? (
        <div className="field">
          <label className="field-label" htmlFor={`${idPrefix}-dept`}>
            Department
          </label>
          <select
            id={`${idPrefix}-dept`}
            className="select full"
            value={draft.departmentId}
            onChange={(e) => changeDepartment(e.target.value)}
          >
            {org.departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <span className="field-hint">
            {department?.gate_action
              ? `Hard gates still apply: ${department.gate_description}`
              : `${department?.name ?? 'This department'} is read-only, so this agent only prepares work for you.`}
          </span>
        </div>
      ) : null}

      <div className="form-row">
        <div className="field">
          <label className="field-label" htmlFor={`${idPrefix}-name`}>
            Name
          </label>
          <input
            id={`${idPrefix}-name`}
            className="input"
            value={draft.name}
            maxLength={60}
            placeholder="e.g. Corrections clerk"
            onChange={(e) => onChange({ ...draft, name: e.target.value })}
          />
        </div>
        <div className="field">
          <label className="field-label" htmlFor={`${idPrefix}-job`}>
            One-line job
          </label>
          <input
            id={`${idPrefix}-job`}
            className="input"
            value={draft.job}
            maxLength={120}
            placeholder="drafts replies to school corrections"
            onChange={(e) => onChange({ ...draft, job: e.target.value })}
          />
        </div>
      </div>

      <div className="field">
        <label className="field-label" htmlFor={`${idPrefix}-role`}>
          Role
        </label>
        <textarea
          id={`${idPrefix}-role`}
          className="textarea"
          value={draft.role}
          maxLength={2000}
          placeholder="Draft a reply to the school that sent corrections. Say what you received and what happens next. Do not claim the changes were applied."
          onChange={(e) => onChange({ ...draft, role: e.target.value })}
        />
        <span className="field-hint">
          What it does, in one or two sentences. Keep it to one job and name the deliverable.
        </span>
      </div>

      {activeTemplate ? (
        <div className="field">
          <span className="field-label">Template limits</span>
          <div className="callout">{activeTemplate.never}</div>
          <label className="field-label" htmlFor={`${idPrefix}-never`} style={{ marginTop: 10 }}>
            Additional limits (optional)
          </label>
          <textarea
            id={`${idPrefix}-never`}
            className="textarea"
            style={{ minHeight: 70 }}
            value={templateNeverAdditions(draft.never, activeTemplate)}
            maxLength={Math.max(3, 1000 - activeTemplate.never.length - 30)}
            placeholder="e.g. Never mention competitor pricing."
            onChange={(e) => onChange({ ...draft, never: withTemplateNever(activeTemplate.never, e.target.value) })}
          />
          <span className="field-hint">
            The template limits always stay in place. Add anything specific to your team.
          </span>
        </div>
      ) : (
        <div className="field">
          <label className="field-label" htmlFor={`${idPrefix}-never`}>
            Never
          </label>
          <textarea
            id={`${idPrefix}-never`}
            className="textarea"
            style={{ minHeight: 70 }}
            value={draft.never}
            maxLength={1000}
            onChange={(e) => onChange({ ...draft, never: e.target.value })}
          />
          <span className="field-hint">What it must never promise, invent, send, or claim.</span>
        </div>
      )}

      <div className="field">
        <label className="field-label" htmlFor={`${idPrefix}-gate`}>
          When it needs your approval
        </label>
        <select
          id={`${idPrefix}-gate`}
          className="select full"
          value={department?.gate_action ? draft.gateMode : 'advisory'}
          disabled={!department?.gate_action}
          onChange={(e) => onChange({ ...draft, gateMode: e.target.value as CustomAgentDraft['gateMode'] })}
        >
          {department?.gate_action ? (
            <>
              <option value="always" disabled={Boolean(gateFloor && gateOrder.always < gateOrder[gateFloor])}>
                Every run waits for me
              </option>
              <option value="screened" disabled={Boolean(gateFloor && gateOrder.screened < gateOrder[gateFloor])}>
                When it asks, or its text mentions the approval subject
              </option>
              <option value="advisory" disabled={Boolean(gateFloor && gateOrder.advisory < gateOrder[gateFloor])}>
                When it asks, or a spot check picks it
              </option>
            </>
          ) : (
            <option value="advisory">Only prepares work for you</option>
          )}
        </select>
        <span className="field-hint">
          {department?.gate_action
            ? `Hard gates still apply: ${department.gate_description}`
            : `${department?.name ?? 'This department'} is read-only, so nothing it writes can be posted or sent.`}
        </span>
      </div>

      <div className="field">
        <span className="field-label" id={`${idPrefix}-reads`}>
          Recent signals it reads
        </span>
        <div className="pill-group" role="group" aria-labelledby={`${idPrefix}-reads`}>
          {SIGNAL_TYPES.map((type) => {
            const on = draft.reads.includes(type);
            const allowed = !activeTemplate || activeTemplate.reads.includes(type);
            return (
              <button
                key={type}
                type="button"
                className={`pill yellow ${on ? 'active' : ''}`}
                aria-pressed={on}
                disabled={!allowed}
                title={allowed ? undefined : 'This signal is outside the template contract.'}
                onClick={() =>
                  onChange({
                    ...draft,
                    reads: on ? draft.reads.filter((t) => t !== type) : [...draft.reads, type],
                    week: on && draft.reads.length === 1 ? false : draft.week,
                  })
                }
              >
                {on ? <Check size={11} /> : <Sparkles size={11} />} {eventTypeLabel(type)}
              </button>
            );
          })}
        </div>
        <span className="field-hint">
          Signals can hold customer details, so choose only what this job needs.
          {activeTemplate
            ? ' This template is limited to the signals it declares; you can remove any you do not want it to read.'
            : ''}
        </span>
        {draft.reads.length ? (
          <label className="check-label" style={{ marginTop: 8 }}>
            <input
              type="checkbox"
              checked={draft.week}
              onChange={(e) => onChange({ ...draft, week: e.target.checked })}
            />
            Read the last 7 days (up to 100 signals) instead of the 8 newest
          </label>
        ) : null}
      </div>

      {showIssues ? (
        <div className="callout error" role="status">
          <strong>Finish these before continuing:</strong>
          <ul className="agent-config-list">
            {issues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {warnings.length ? (
        <div className="callout template-warning">
          <strong>Best-practice suggestions</strong>
          <ul className="agent-config-list">
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
