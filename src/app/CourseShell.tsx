import type { ReactNode, RefObject } from 'react';
import { type Locale, translate } from '../i18n/translate';
import { percentOf } from './organizer-text';
import { PanelBar } from './PanelBar';
import { COURSE_TABS, type CourseTab } from './sections';

interface CourseShellProps {
  readonly locale: Locale;
  readonly title: string;
  /** The subject, when the title is only one topic of it. */
  readonly subject: string | null;
  readonly titleRef: RefObject<HTMLHeadingElement | null> | null;
  /** From 0 to 1. */
  readonly mastery: number;
  readonly tab: CourseTab;
  /** In all topics of the subject. */
  readonly fileCount: number;
  /** The map takes the whole window and shows the title itself. */
  readonly isFull: boolean;
  readonly onBack: () => void;
  readonly onClose: () => void;
  readonly onTab: (tab: CourseTab) => void;
  /** In the same place with and without the header, so the map keeps its zoom and position. */
  readonly children: ReactNode;
}

export function CourseShell(props: CourseShellProps) {
  const {
    locale,
    title,
    subject,
    titleRef,
    mastery,
    tab,
    fileCount,
    isFull,
    onBack,
    onClose,
    onTab,
    children,
  } = props;
  return (
    <div className="course">
      {!isFull && (
        <header className="course-header">
          <PanelBar locale={locale} onBack={onBack} onClose={onClose} />
          <div className="course-title">
            <div className="course-name">
              {subject !== null && <p className="eyebrow">{subject}</p>}
              <h1 ref={titleRef} tabIndex={-1}>
                {title}
              </h1>
            </div>
            <ReadinessBar locale={locale} percent={percentOf(mastery)} />
          </div>
          <nav className="course-tabs" aria-label={translate(locale, 'nav.course')}>
            {COURSE_TABS.map((name) => (
              <button
                key={name}
                type="button"
                className="course-tab"
                data-course-tab={name}
                aria-current={name === tab ? 'page' : undefined}
                onClick={() => onTab(name)}
              >
                {translate(locale, `nav.${name}`)}{' '}
                {name === 'topics' && fileCount > 0 && (
                  <span className="course-tab-count" data-file-total={fileCount}>
                    {translate(locale, 'topics.status.count', { count: fileCount })}
                  </span>
                )}
              </button>
            ))}
          </nav>
        </header>
      )}
      {children}
    </div>
  );
}

function ReadinessBar({ locale, percent }: { readonly locale: Locale; readonly percent: number }) {
  return (
    <div className="readiness" data-readiness={percent}>
      <div className="readiness-track" aria-hidden="true">
        <div style={{ width: `${percent}%` }} />
      </div>
      <p>{translate(locale, 'risk.mastery', { percent })}</p>
    </div>
  );
}
