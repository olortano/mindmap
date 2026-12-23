import { useEffect, useRef, useState } from 'react';
import {
  type ListedTopic,
  type SubjectFile,
  subjectFiles,
  topicName,
} from '../domain/course/topic';
import { type Locale, translate } from '../i18n/translate';
import { formatText } from './topic-text';

interface SubjectFilesProps {
  readonly locale: Locale;
  readonly topics: readonly ListedTopic[];
}

const TITLE_ID = 'subject-files-title';

export function SubjectFiles({ locale, topics }: SubjectFilesProps) {
  const files = subjectFiles(topics);
  return (
    <section className="organizer-card subject-files" data-subject-files={files.length}>
      <h2 id={TITLE_ID}>{translate(locale, 'topics.allFiles', { count: files.length })}</h2>
      {files.length === 0 ? (
        <p className="hint">{translate(locale, 'topics.allFiles.none')}</p>
      ) : (
        <FileList files={files} />
      )}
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
            data-of-topic={topic.id}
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
