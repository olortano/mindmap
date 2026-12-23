import { useEffect, useRef, useState } from 'react';
import {
  type ListedTopic,
  type SubjectFile,
  subjectFiles,
  topicName,
} from '../domain/course/topic';
import { type Locale, translate } from '../i18n/translate';
import { Icon } from './Icon';
import { formatText } from './topic-text';

interface SubjectFilesProps {
  readonly locale: Locale;
  readonly topics: readonly ListedTopic[];
}

const TITLE_ID = 'subject-files-title';
const CONTENT_ID = 'subject-files-content';

export function SubjectFiles(props: SubjectFilesProps) {
  const [isOpen, setIsOpen] = useState(false);
  return <SubjectFilesCard {...props} isOpen={isOpen} onToggle={() => setIsOpen(!isOpen)} />;
}

interface SubjectFilesCardProps extends SubjectFilesProps {
  readonly isOpen: boolean;
  readonly onToggle: () => void;
}

export function SubjectFilesCard({ locale, topics, isOpen, onToggle }: SubjectFilesCardProps) {
  const files = subjectFiles(topics);
  const card = useRef<HTMLElement>(null);
  // The card is the last one on the page, so what it folds out starts below the window.
  useEffect(() => {
    if (isOpen) card.current?.scrollIntoView({ block: 'nearest' });
  }, [isOpen]);
  return (
    <section ref={card} className="organizer-card subject-files" data-subject-files={files.length}>
      <h2 id={TITLE_ID}>
        <button
          type="button"
          className="subject-files-toggle"
          data-action="toggle-files"
          aria-expanded={isOpen}
          aria-controls={CONTENT_ID}
          onClick={onToggle}
        >
          <Icon name={isOpen ? 'open' : 'closed'} />
          {translate(locale, 'topics.allFiles', { count: files.length })}
        </button>
      </h2>
      <div id={CONTENT_ID} hidden={!isOpen}>
        {isOpen &&
          (files.length === 0 ? (
            <p className="hint">{translate(locale, 'topics.allFiles.none')}</p>
          ) : (
            <FileList files={files} />
          ))}
      </div>
    </section>
  );
}

function FileList({ files }: { readonly files: readonly SubjectFile[] }) {
  const list = useRef<HTMLDivElement>(null);
  const [isLong, setIsLong] = useState(false);
  useEffect(() => {
    const element = list.current;
    if (element === null) return;
    const observer = new ResizeObserver(() =>
      setIsLong(element.scrollHeight > element.clientHeight),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // Nothing in the list takes the focus, so the keyboard could not scroll it without a stop here.
  const stop = isLong ? { tabIndex: 0, role: 'region', 'aria-labelledby': TITLE_ID } : {};
  return (
    <div ref={list} className="subject-files-list" data-subject-files-list {...stop}>
      <ul>
        {files.map(({ topic, file }) => (
          <li
            key={`${topic.id}/${file.name}`}
            className="subject-file"
            data-subject-file={file.name}
            data-format={file.format}
          >
            <span className="topic-format file-badge" data-file-badge>
              {formatText(file)}
            </span>
            <div>
              <p className="row-title">{file.name}</p>
              <p className="row-meta">{topicName(topic)}</p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
