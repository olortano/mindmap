import { type Locale, translate } from '../i18n/translate';

const TABS = ['review', 'exercise'] as const;
export type PracticeTab = (typeof TABS)[number];

interface PracticeTabsProps {
  readonly locale: Locale;
  readonly current: PracticeTab;
  readonly counts: Readonly<Record<PracticeTab, number>>;
  readonly onOpen: (tab: PracticeTab) => void;
}

export function PracticeTabs({ locale, current, counts, onOpen }: PracticeTabsProps) {
  return (
    <nav className="tabs" aria-label={translate(locale, 'practice.label')}>
      {TABS.map((tab) => (
        <button
          key={tab}
          type="button"
          className="tab"
          data-tab={tab}
          aria-current={tab === current ? 'page' : undefined}
          onClick={(event) => {
            // WebKit does not focus a button on click, and the focus has to stay here.
            event.currentTarget.focus();
            if (tab !== current) onOpen(tab);
          }}
        >
          {translate(locale, `practice.${tab}`, { count: counts[tab] })}
        </button>
      ))}
    </nav>
  );
}
