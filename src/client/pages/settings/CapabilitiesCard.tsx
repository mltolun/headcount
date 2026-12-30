import { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { AgentHandoff, DataTableSummary, KnowledgeDocument, OrgResponse, OutcomeSummary } from '@shared/types';
import { api, post } from '../../api';
import { Badge, Spinner, useToast } from '../../components/ui';
import { friendlyError } from '../../utils';

interface Props {
  tick: number;
  onChanged: () => void;
}

export function CapabilitiesCard({ tick, onChanged }: Props) {
  const toast = useToast();
  const [documents, setDocuments] = useState<KnowledgeDocument[]>([]);
  const [tables, setTables] = useState<DataTableSummary[]>([]);
  const [handoffs, setHandoffs] = useState<AgentHandoff[]>([]);
  const [outcomes, setOutcomes] = useState<OutcomeSummary | null>(null);
  const [org, setOrg] = useState<OrgResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [docTitle, setDocTitle] = useState('');
  const [docDept, setDocDept] = useState('');
  const [docBody, setDocBody] = useState('');
  const [tableName, setTableName] = useState('');
  const [tableDept, setTableDept] = useState('');
  const [tableCsv, setTableCsv] = useState('');
  const [fromAgent, setFromAgent] = useState('');
  const [toAgent, setToAgent] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [k, d, h, o, g] = await Promise.all([
        api<{ documents: KnowledgeDocument[] }>('/api/knowledge'),
        api<{ tables: DataTableSummary[] }>('/api/data/tables'),
        api<{ handoffs: AgentHandoff[] }>('/api/handoffs'),
        api<{ summary: OutcomeSummary }>('/api/outcomes'),
        api<OrgResponse>('/api/org'),
      ]);
      setDocuments(k.documents);
      setTables(d.tables);
      setHandoffs(h.handoffs);
      setOutcomes(o.summary);
      setOrg(g);
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load, tick]);

  const agents = org
    ? org.departments.flatMap((dept) => dept.agents.map((agent) => ({ ...agent, department_name: dept.name })))
    : [];

  async function addDocument() {
    setBusy(true);
    try {
      await post('/api/knowledge', {
        title: docTitle.trim(),
        body: docBody.trim(),
        department_id: docDept || null,
      });
      setDocTitle('');
      setDocBody('');
      toast.success('Knowledge document saved.');
      await load();
      onChanged();
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function deleteDocument(id: string) {
    try {
      await api(`/api/knowledge/${id}`, { method: 'DELETE' });
      await load();
      onChanged();
    } catch (err) {
      toast.error(friendlyError(err));
    }
  }

  async function addTable() {
    setBusy(true);
    try {
      await post('/api/data/tables', { name: tableName.trim(), department_id: tableDept || null, csv: tableCsv });
      setTableName('');
      setTableCsv('');
      toast.success('Data table saved.');
      await load();
      onChanged();
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function deleteTable(id: string) {
    try {
      await api(`/api/data/tables/${id}`, { method: 'DELETE' });
      await load();
      onChanged();
    } catch (err) {
      toast.error(friendlyError(err));
    }
  }

  async function addHandoff() {
    setBusy(true);
    try {
      await post('/api/handoffs', { from_agent_id: fromAgent, to_agent_id: toAgent });
      setFromAgent('');
      setToAgent('');
      toast.success('Handoff saved.');
      await load();
      onChanged();
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function deleteHandoff(id: string) {
    try {
      await api(`/api/handoffs/${id}`, { method: 'DELETE' });
      await load();
      onChanged();
    } catch (err) {
      toast.error(friendlyError(err));
    }
  }

  const deptName = (id: string | null) => org?.departments.find((dept) => dept.id === id)?.name ?? id;

  return (
    <section className="settings-section" id="capabilities" aria-labelledby="capabilities-title">
      <div className="page-head">
        <div className="page-head-main">
          <div className="card-kicker">Settings</div>
          <h2 className="section-title" id="capabilities-title">
            Capabilities &amp; handoffs
          </h2>
          <p className="page-sub">
            Opt agents into read-only knowledge, web research, and imported data. Set one-step handoffs and see what
            happened after approval.
          </p>
        </div>
      </div>

      {loading ? (
        <p className="muted">Loading…</p>
      ) : (
        <div className="settings-grid">
          <div className="settings-col">
            <section className="card setting-card" aria-labelledby="knowledge-title">
              <div className="setting-card-head">
                <div>
                  <h3 className="card-title" id="knowledge-title">
                    Company knowledge
                  </h3>
                  <p className="field-hint">
                    Help articles, policies, and facts agents can search. Company-wide, or limited to one department.
                  </p>
                </div>
              </div>
              <div className="form-row">
                <div className="field">
                  <label className="field-label" htmlFor="knowledge-title-input">
                    Title
                  </label>
                  <input
                    id="knowledge-title-input"
                    className="input"
                    value={docTitle}
                    maxLength={120}
                    onChange={(e) => setDocTitle(e.target.value)}
                    placeholder="Refund policy"
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="knowledge-dept">
                    Who can search it
                  </label>
                  <select
                    id="knowledge-dept"
                    className="select full"
                    value={docDept}
                    onChange={(e) => setDocDept(e.target.value)}
                  >
                    <option value="">Every department</option>
                    {org?.departments.map((dept) => (
                      <option key={dept.id} value={dept.id}>
                        {dept.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="knowledge-body">
                  Text
                </label>
                <textarea
                  id="knowledge-body"
                  className="textarea"
                  rows={4}
                  value={docBody}
                  maxLength={20_000}
                  onChange={(e) => setDocBody(e.target.value)}
                  placeholder="Paste help articles, policies, or product facts…"
                />
              </div>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={busy || !docTitle.trim() || !docBody.trim()}
                onClick={() => void addDocument()}
              >
                {busy ? <Spinner size={13} /> : <Plus size={13} />} Add document
              </button>
              {documents.length ? (
                <ul className="source-list">
                  {documents.map((doc) => (
                    <li key={doc.id}>
                      <span className="check-body">
                        <strong>{doc.title}</strong>
                        <span>
                          {doc.department_id ? deptName(doc.department_id) : 'Every department'} · {doc.chunk_count}{' '}
                          chunk
                          {doc.chunk_count === 1 ? '' : 's'}
                        </span>
                      </span>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Remove ${doc.title}`}
                        onClick={() => void deleteDocument(doc.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="empty-mini">No knowledge documents yet.</div>
              )}
            </section>

            <section className="card setting-card" aria-labelledby="tables-title">
              <div className="setting-card-head">
                <div>
                  <h3 className="card-title" id="tables-title">
                    Imported data tables
                  </h3>
                  <p className="field-hint">
                    Small CSV tables agents can query with safe filters. Nothing is written back to your tools.
                  </p>
                </div>
              </div>
              <div className="form-row">
                <div className="field">
                  <label className="field-label" htmlFor="table-name-input">
                    Table name
                  </label>
                  <input
                    id="table-name-input"
                    className="input"
                    value={tableName}
                    maxLength={40}
                    onChange={(e) => setTableName(e.target.value)}
                    placeholder="Orders"
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="table-dept">
                    Who can query it
                  </label>
                  <select
                    id="table-dept"
                    className="select full"
                    value={tableDept}
                    onChange={(e) => setTableDept(e.target.value)}
                  >
                    <option value="">Every department</option>
                    {org?.departments.map((dept) => (
                      <option key={dept.id} value={dept.id}>
                        {dept.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="table-csv">
                  CSV
                </label>
                <textarea
                  id="table-csv"
                  className="textarea"
                  rows={4}
                  value={tableCsv}
                  onChange={(e) => setTableCsv(e.target.value)}
                  placeholder={'customer,amount\nMaya,49'}
                />
              </div>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={busy || !tableName.trim() || !tableCsv.trim()}
                onClick={() => void addTable()}
              >
                {busy ? <Spinner size={13} /> : <Plus size={13} />} Import table
              </button>
              {tables.length ? (
                <ul className="source-list">
                  {tables.map((table) => (
                    <li key={table.id}>
                      <span className="check-body">
                        <strong>{table.name}</strong>
                        <span>
                          {table.department_id ? deptName(table.department_id) : 'Every department'} · {table.row_count}{' '}
                          row{table.row_count === 1 ? '' : 's'} · {table.columns.length} column
                          {table.columns.length === 1 ? '' : 's'}
                        </span>
                      </span>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Remove ${table.name}`}
                        onClick={() => void deleteTable(table.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="empty-mini">No imported tables yet.</div>
              )}
            </section>
          </div>

          <div className="settings-col">
            <section className="card setting-card" aria-labelledby="handoffs-title">
              <div className="setting-card-head">
                <div>
                  <h3 className="card-title" id="handoffs-title">
                    Agent handoffs
                  </h3>
                  <p className="field-hint">
                    Start one next agent after a run finishes or is approved. Handoffs run one step only, so they cannot
                    loop.
                  </p>
                </div>
              </div>
              <div className="form-row">
                <div className="field">
                  <label className="field-label" htmlFor="handoff-from">
                    After this agent
                  </label>
                  <select
                    id="handoff-from"
                    className="select full"
                    value={fromAgent}
                    onChange={(e) => setFromAgent(e.target.value)}
                  >
                    <option value="">Choose an agent</option>
                    {agents.map((agent) => (
                      <option key={agent.id} value={agent.id}>
                        {agent.department_name} / {agent.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="handoff-to">
                    Start next agent
                  </label>
                  <select
                    id="handoff-to"
                    className="select full"
                    value={toAgent}
                    onChange={(e) => setToAgent(e.target.value)}
                  >
                    <option value="">Choose an agent</option>
                    {agents.map((agent) => (
                      <option key={agent.id} value={agent.id}>
                        {agent.department_name} / {agent.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={busy || !fromAgent || !toAgent}
                onClick={() => void addHandoff()}
              >
                {busy ? <Spinner size={13} /> : <Plus size={13} />} Add handoff
              </button>
              {handoffs.length ? (
                <ul className="source-list">
                  {handoffs.map((handoff) => (
                    <li key={handoff.id}>
                      <span className="check-body">
                        <strong>
                          {handoff.from_agent_name} → {handoff.to_agent_name}
                        </strong>
                        <span>
                          {handoff.from_department_id} → {handoff.to_department_id}
                        </span>
                      </span>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Remove handoff from ${handoff.from_agent_name} to ${handoff.to_agent_name}`}
                        onClick={() => void deleteHandoff(handoff.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="empty-mini">No handoffs yet.</div>
              )}
            </section>

            <section className="card setting-card" aria-labelledby="outcomes-title">
              <div className="setting-card-head">
                <div>
                  <h3 className="card-title" id="outcomes-title">
                    Outcomes after approval
                  </h3>
                  <p className="field-hint">
                    Approved work stays pending until a connected app reports back, or you record executed or failed.
                  </p>
                </div>
              </div>
              {outcomes ? (
                <ul className="source-list">
                  <li>
                    <span className="check-body">
                      <strong>Pending</strong>
                      <span>Waiting for the connected app or owner</span>
                    </span>
                    <Badge tone={outcomes.pending ? 'yellow' : 'neutral'}>{outcomes.pending}</Badge>
                  </li>
                  <li>
                    <span className="check-body">
                      <strong>Executed</strong>
                      <span>Reported as completed</span>
                    </span>
                    <Badge tone="green">{outcomes.executed}</Badge>
                  </li>
                  <li>
                    <span className="check-body">
                      <strong>Failed</strong>
                      <span>Reported as not completed</span>
                    </span>
                    <Badge tone={outcomes.failed ? 'red' : 'neutral'}>{outcomes.failed}</Badge>
                  </li>
                  <li>
                    <span className="check-body">
                      <strong>Rejected</strong>
                      <span>Stopped by your decision</span>
                    </span>
                    <Badge tone="neutral">{outcomes.rejected}</Badge>
                  </li>
                  <li>
                    <span className="check-body">
                      <strong>Edited drafts</strong>
                      <span>Approved after you changed the draft</span>
                    </span>
                    <Badge tone={outcomes.edited ? 'yellow' : 'neutral'}>{outcomes.edited}</Badge>
                  </li>
                </ul>
              ) : (
                <div className="empty-mini">No outcomes recorded yet.</div>
              )}
            </section>
          </div>
        </div>
      )}
    </section>
  );
}
