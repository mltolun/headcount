import { useCallback, useEffect, useState } from 'react';
import type { AgentHandoff, DataTableSummary, KnowledgeDocument, OrgResponse, OutcomeSummary } from '@shared/types';
import { api, post } from '../../api';
import { friendlyError } from '../../utils';
import { useToast } from '../../components/ui';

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

  return (
    <div className="card" style={{ marginTop: 18 }}>
      <div className="card-head">
        <div>
          <h2 className="card-title">Agent capabilities &amp; handoffs</h2>
          <p className="card-sub">
            Read-only knowledge, web research, imported data, and the next agent to start after a run.
          </p>
        </div>
      </div>
      {loading ? (
        <p className="muted">Loading…</p>
      ) : (
        <div style={{ display: 'grid', gap: 22 }}>
          <section aria-labelledby="knowledge-title">
            <h3 id="knowledge-title" className="section-label">
              Company knowledge
            </h3>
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
                rows={3}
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
              Add document
            </button>
            {documents.length ? (
              <ul style={{ margin: '10px 0 0', paddingLeft: 18, fontSize: 12.5 }}>
                {documents.map((doc) => (
                  <li key={doc.id}>
                    <strong>{doc.title}</strong> · {doc.department_id || 'every department'} · {doc.chunk_count} chunk
                    {doc.chunk_count === 1 ? '' : 's'}{' '}
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => void deleteDocument(doc.id)}>
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>
                No documents yet.
              </p>
            )}
          </section>

          <section aria-labelledby="tables-title">
            <h3 id="tables-title" className="section-label">
              Imported data tables
            </h3>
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
                rows={3}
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
              Import table
            </button>
            {tables.length ? (
              <ul style={{ margin: '10px 0 0', paddingLeft: 18, fontSize: 12.5 }}>
                {tables.map((table) => (
                  <li key={table.id}>
                    <strong>{table.name}</strong> · {table.department_id || 'every department'} · {table.row_count} row
                    {table.row_count === 1 ? '' : 's'}{' '}
                    <button type="button" className="btn btn-sm btn-ghost" onClick={() => void deleteTable(table.id)}>
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>
                No tables yet.
              </p>
            )}
          </section>

          <section aria-labelledby="handoffs-title">
            <h3 id="handoffs-title" className="section-label">
              Agent handoffs
            </h3>
            <div className="form-row">
              <div className="field">
                <label className="field-label" htmlFor="handoff-from">
                  After this agent finishes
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
                  Start this agent next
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
              Add handoff
            </button>
            {handoffs.length ? (
              <ul style={{ margin: '10px 0 0', paddingLeft: 18, fontSize: 12.5 }}>
                {handoffs.map((handoff) => (
                  <li key={handoff.id}>
                    <strong>{handoff.from_agent_name}</strong> → {handoff.to_agent_name}{' '}
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => void deleteHandoff(handoff.id)}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>
                No handoffs yet. Handoffs run one step only, so they cannot loop.
              </p>
            )}
          </section>

          {outcomes ? (
            <section aria-labelledby="outcomes-title">
              <h3 id="outcomes-title" className="section-label">
                Outcomes after approval
              </h3>
              <p className="muted" style={{ fontSize: 12.5 }}>
                Pending {outcomes.pending} · Executed {outcomes.executed} · Failed {outcomes.failed} · Rejected{' '}
                {outcomes.rejected} · Edited drafts {outcomes.edited}
              </p>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
