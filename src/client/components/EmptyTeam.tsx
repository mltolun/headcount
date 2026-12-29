import { ArrowRight, Plug, Plus, Sparkles } from 'lucide-react';

/** What an owner without agents does first. */
export function EmptyTeam({
  onAdd,
  onCustom,
  onNavigate,
}: {
  onAdd: () => void;
  onCustom: () => void;
  onNavigate: (path: string) => void;
}) {
  return (
    <section className="card card-pad empty-team" aria-labelledby="empty-team-title">
      <div>
        <h2 className="card-title" id="empty-team-title">
          Your team is empty
        </h2>
        <p className="muted">
          Connect your website, then add an agent for the first job it has. Add the next one when you need it.
        </p>
      </div>
      <div className="head-actions">
        <button type="button" className="btn btn-primary" onClick={() => onNavigate('/settings#connect')}>
          <Plug size={15} /> Connect your website <ArrowRight size={15} />
        </button>
        <button type="button" className="btn" onClick={onAdd}>
          <Plus size={15} /> Add an agent
        </button>
        <button type="button" className="btn" onClick={onCustom}>
          <Sparkles size={15} /> Create your own
        </button>
      </div>
    </section>
  );
}
