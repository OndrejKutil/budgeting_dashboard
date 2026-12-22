import type { ReactNode } from 'react';
import { Link2, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useUser } from '@/contexts/user-context';
import { PageTitle } from './InvestmentsHeader';

interface EmptyInvestmentsProps {
  canConnect: boolean;
  onConnect: () => void;
  onAdd: () => void;
}

/** Shown before there is any holding: the two ways to get one in. */
export function EmptyInvestments({ canConnect, onConnect, onAdd }: EmptyInvestmentsProps) {
  const { t } = useUser();
  return (
    <div>
      <PageTitle />
      <p className="mt-8 max-w-[42rem] text-[1.375rem] font-light leading-snug tracking-[-0.01em] sm:mt-10 sm:text-[1.625rem]">
        {t('pages.investments.emptyLead')}
      </p>
      <div className="mt-7 grid max-w-[56.25rem] gap-5 md:grid-cols-2">
        {canConnect && (
          <Choice
            icon={<Link2 className="h-6 w-6" aria-hidden="true" />}
            title={t('pages.investments.connectT212')}
            text={t('pages.investments.connectCardText')}
          >
            <Button className="h-11 px-[1.125rem]" onClick={onConnect}>
              {t('pages.investments.connect')}
            </Button>
          </Choice>
        )}
        <Choice
          icon={<Plus className="h-6 w-6" aria-hidden="true" />}
          title={t('pages.investments.typeThemIn')}
          text={t(canConnect ? 'pages.investments.typeThemInText' : 'pages.investments.typeThemInOnlyText')}
        >
          <Button variant={canConnect ? 'outline' : 'default'} className="h-11 px-[1.125rem]" onClick={onAdd}>
            {t('pages.investments.addAHolding')}
          </Button>
        </Choice>
      </div>
      <p className="mt-7 max-w-[47rem] text-[0.8125rem] leading-relaxed text-muted-foreground">
        {t(canConnect ? 'pages.investments.emptyNote' : 'pages.investments.emptyNoteManual')}
      </p>
    </div>
  );
}

function Choice({ icon, title, text, children }: { icon: ReactNode; title: string; text: string; children: ReactNode }) {
  return (
    <section className="flex flex-col items-start rounded-[1.375rem] border border-foreground/20 p-7">
      <span className="text-primary">{icon}</span>
      <h2 className="mt-4 text-[1.1875rem] font-medium">{title}</h2>
      <p className="mb-6 mt-2 text-[0.9375rem] leading-normal text-muted-foreground">{text}</p>
      <div className="mt-auto">{children}</div>
    </section>
  );
}
