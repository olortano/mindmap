import type { StudySubject } from '../domain/kb-intake/study-set';
import { translate } from '../i18n/translate';
import {
  ChatBody,
  type ChatProps,
  ProviderLine,
  SubjectSelect,
  useChatRoot,
  ViewToggle,
} from './Chat';
import { PanelBar } from './PanelBar';
import { Professor } from './Professor';
import type { ProfessorMood } from './tutor-state';

interface ProfessorScreenProps {
  readonly chat: ChatProps;
  readonly subjects: readonly StudySubject[];
  readonly mood: ProfessorMood;
  readonly onBack: () => void;
}

export function ProfessorScreen({ chat, subjects, mood, onBack }: ProfessorScreenProps) {
  const { locale, screen, subject, onAction, onSubject, onClose } = chat;
  const root = useChatRoot(chat);
  return (
    <div {...root} className="professor-page" data-professor-page>
      <PanelBar locale={locale} onBack={onBack} onClose={onClose} />
      <header className="professor-header">
        <Professor locale={locale} mood={mood} />
        <div className="professor-title">
          <h1>{translate(locale, 'tutor.heading')}</h1>
          <ProviderLine locale={locale} provider={chat.tutor.provider} />
        </div>
        {screen.view === 'chat' && (
          <SubjectSelect
            locale={locale}
            subject={subject}
            choices={subjects}
            onSubject={onSubject}
          />
        )}
        <ViewToggle locale={locale} screen={screen} onAction={onAction} showsName={true} />
      </header>
      <ChatBody chat={chat} />
    </div>
  );
}
