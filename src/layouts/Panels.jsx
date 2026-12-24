import { AppIcon, AppText, groupByCategory } from '../apps.jsx';
import { SearchButton } from '../Palette.jsx';
import { downSentence, statusOf } from '../status.js';

export default function Panels({ title, apps, lastCheck, actions, dragProps, onSearch }) {
  const featured = apps.filter((a) => a.featured);
  const down = downSentence(apps);

  const link = (app) => (
    <a
      key={app.url}
      {...dragProps(app)}
      className={`app ${statusOf(app) === 'down' ? 'is-down' : ''}`}
      href={app.url}
      target="_blank"
      rel="noopener noreferrer"
      title={app.url}
    >
      <AppIcon app={app} />
      <AppText app={app} />
    </a>
  );

  return (
    <div className="l-panels">
      <header className="header">
        <div>
          <h1>{title}</h1>
          <p className="summary" role="status">
            {lastCheck ? <span className={down ? 'status-down' : ''}>{down ?? 'Tout fonctionne'}</span> : 'Vérification…'}
            {lastCheck && ` · vérifié à ${lastCheck.toLocaleTimeString('fr-FR')}`}
          </p>
        </div>
        {actions}
      </header>

      <main>
        <SearchButton onClick={onSearch} />
        {featured.length > 0 && (
          <section className="featured" aria-label="Apps mises en avant">
            {featured.map(link)}
          </section>
        )}
        <div className="groups">
          {groupByCategory(apps.filter((a) => !a.featured)).map((group) => (
            <section key={group.name || '_'} className="group">
              {group.name && <h2>{group.name}</h2>}
              <div className="group-apps">{group.apps.map(link)}</div>
            </section>
          ))}
        </div>
      </main>
    </div>
  );
}
