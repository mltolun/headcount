import { Copy } from 'lucide-react';
import { useToast } from '../../components/ui';

/** Text to paste somewhere else, with a button that copies it. */
export function CopyBlock({ label, text }: { label: string; text: string }) {
  const toast = useToast();
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`${label} copied.`);
    } catch {
      toast.error('Could not copy. Select the text and copy it yourself.');
    }
  }
  return (
    <div className="copy-block">
      <pre tabIndex={0} aria-label={label}>
        {text}
      </pre>
      <button type="button" className="btn btn-sm" onClick={copy} aria-label={`Copy ${label.toLowerCase()}`}>
        <Copy size={13} /> Copy
      </button>
    </div>
  );
}
