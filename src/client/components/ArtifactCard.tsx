import { ImageIcon } from 'lucide-react';
import type { Artifact } from '@shared/types';
import { Markdown } from './ui';

export function ArtifactCard({ artifact }: { artifact: Artifact }) {
  const meta = artifact.meta || {};
  const svg = typeof meta.svg === 'string' ? meta.svg : null;
  const alt = typeof meta.alt === 'string' ? meta.alt : artifact.title;
  const tags = Array.isArray(meta.tags)
    ? (meta.tags as unknown[]).filter((t): t is string => typeof t === 'string')
    : [];
  return (
    <div className="artifact-card">
      <div className="artifact-head">
        <div className="artifact-title">
          {artifact.kind === 'image' ? (
            <ImageIcon size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} aria-hidden="true" />
          ) : null}
          {artifact.title}
        </div>
        <span className="artifact-kind">{artifact.kind.replace(/_/g, ' ')}</span>
      </div>
      <div className="artifact-body">
        {svg && /^<svg[\s>]/i.test(svg.trim()) ? (
          <img
            className="artifact-image"
            alt={alt}
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`}
          />
        ) : null}
        {artifact.body ? <Markdown text={artifact.body} /> : null}
        {tags.length > 0 && (
          <div className="tag-row">
            {tags.map((t, i) => (
              <span className="tag" key={`${t}-${i}`}>
                {t}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
