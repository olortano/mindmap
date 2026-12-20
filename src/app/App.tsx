import { useEffect, useState } from 'react';
import { LOCALES, type Locale, translate } from '../i18n/translate';
import { openSession, type Session, saveLocale } from './session';

type DatabaseState =
  { status: 'opening' } | { status: 'ready'; session: Session } | { status: 'error' };

export function App() {
  const [locale, setLocale] = useState<Locale>(navigator.language.startsWith('pl') ? 'pl' : 'en');
  const [database, setDatabase] = useState<DatabaseState>({ status: 'opening' });

  useEffect(() => {
    let active = true;
    openSession().then(
      (session) => {
        if (!active) return;
        setDatabase({ status: 'ready', session });
        if (session.savedLocale !== null) setLocale(session.savedLocale);
      },
      (error: unknown) => {
        console.error('Opening the local database failed', error);
        if (active) setDatabase({ status: 'error' });
      },
    );
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  function chooseLocale(next: Locale) {
    setLocale(next);
    if (database.status === 'ready') {
      saveLocale(database.session, next).catch((error: unknown) => {
        console.error('Saving the language failed', error);
      });
    }
  }

  return (
    <main>
      <fieldset>
        <legend>{translate(locale, 'language.label')}</legend>
        {LOCALES.map((option) => (
          <button
            key={option}
            type="button"
            lang={option}
            aria-pressed={option === locale}
            onClick={() => chooseLocale(option)}
          >
            {option.toUpperCase()}
          </button>
        ))}
      </fieldset>
      <h1>mindmap</h1>
      <p>{translate(locale, 'app.tagline')}</p>
      <p role="status" data-database={database.status}>
        {database.status === 'ready'
          ? translate(locale, 'database.ready', { version: database.session.schemaVersion })
          : translate(locale, `database.${database.status}`)}
      </p>
    </main>
  );
}
