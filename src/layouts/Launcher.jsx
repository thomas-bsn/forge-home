import { useEffect, useState } from 'react';
import { AppIcon, Dot, SecretMark, groupByCategory } from '../apps.jsx';
import { SearchButton } from '../Palette.jsx';
import { STATUS_LABEL, statusOf } from '../status.js';

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 10_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

export default function Launcher({ title, apps, summary, actions, dragProps, onSearch }) {
  const now = useClock();
  const hour = now.getHours();
  const greeting = hour >= 5 && hour < 18 ? 'Bonjour' : 'Bonsoir';

  return (
    <div className="l-launcher">
      <div className="l-launcher-actions">{actions}</div>
      <div className="hero">
        <div className="clock">{now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</div>
        <div className="hello">
          {greeting} · {title} · {summary}
        </div>
        <SearchButton onClick={onSearch} />
      </div>

      {groupByCategory(apps).map((group) => (
        <section key={group.name || '_'} className="group">
          {group.name && <h2>{group.name}</h2>}
          <div className="tiles">
            {group.apps.map((app) => {
              const status = statusOf(app);
              return (
                <a
                  key={app.url}
                  {...dragProps(app)}
                  className={`tile ${status === 'down' ? 'is-down' : ''}`}
                  href={app.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={`${app.description ? `${app.description}\n` : ''}${app.url} · ${STATUS_LABEL[status]}${app.responseTime && status !== 'down' ? ` · ${app.responseTime} ms` : ''}`}
                >
                  <span className="tile-icon">
                    <AppIcon app={app} />
                    <Dot status={status} />
                  </span>
                  <span className="label">
                    {app.name}
                    {app.secret && <SecretMark />}
                  </span>
                </a>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
