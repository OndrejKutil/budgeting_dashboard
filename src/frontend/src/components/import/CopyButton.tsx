import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useUser } from '@/contexts/user-context';
import { notify } from '@/lib/notify';

/** A button that copies `text` and says so for a moment. */
export function CopyButton({ text, label, primary = false }: { text: string; label: string; primary?: boolean }) {
  const { t } = useUser();
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      notify.error(t('pages.imports.copyFailed'));
    }
  };

  return (
    <Button type="button" variant={primary ? 'default' : 'outline'} className="h-10 shrink-0 px-4" onClick={() => void copy()}>
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      <span aria-live="polite">{copied ? t('pages.imports.copied') : label}</span>
    </Button>
  );
}

