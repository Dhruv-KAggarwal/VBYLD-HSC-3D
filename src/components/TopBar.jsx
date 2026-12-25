/** The strip along the top: where you are, and the way to everywhere else. */

import { FolderOpen, Moon, Plus, Server, Sun, UserRound } from 'lucide-react';

export function Logo({ size = 22 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 2 21.5 7.5v9L12 22l-9.5-5.5v-9z" fill="var(--color-accent)" />
      <path d="M12 2 21.5 7.5 12 13 2.5 7.5z" fill="#fff" fillOpacity=".42" />
      <path d="M12 13v9l-9.5-5.5v-9z" fill="#000" fillOpacity=".2" />
    </svg>
  );
}

export function TopBar({ screen, onScreen, title, building, hardware, theme, onTheme, account, sharing, onDialog }) {
  const tab = (id, label, Icon) => (
    <button
      type="button"
      aria-current={screen === id ? 'page' : undefined}
      className={`btn btn-quiet ${screen === id ? 'bg-card text-ink' : 'text-ink-soft'}`}
      onClick={() => onScreen(id)}
    ><Icon size={16} aria-hidden="true" />{label}</button>
  );
  return (
    <header className="h-14 shrink-0 flex items-center gap-2 px-4 bg-panel border-b border-line">
      <button type="button" className="flex items-center gap-2 mr-3 cursor-pointer" onClick={() => onScreen('library')} aria-label="Skyforge, open the library">
        <Logo />
        <span className="font-semibold text-[15px]" style={{ fontStretch: '112%' }}>Skyforge</span>
      </button>
      <nav className="flex gap-1" aria-label="Main">
        {tab('library', 'My models', FolderOpen)}
        {tab('new', 'New model', Plus)}
      </nav>
      {title && (
        <button
          type="button"
          onClick={() => onScreen('model')}
          aria-current={screen === 'model' ? 'page' : undefined}
          className={`btn btn-quiet min-w-0 max-w-[36ch] ${screen === 'model' ? 'bg-card text-ink' : 'text-ink-soft'}`}
        >
          {building != null && <span className="font-semibold text-accent-ink tabular-nums">{Math.round(building)}%</span>}
          <span className="truncate">{title}</span>
        </button>
      )}
      <div className="ml-auto flex items-center gap-2 min-w-0">
        {hardware && <span className="kicker truncate max-lg:hidden max-w-[40ch]" title="The graphics card, its memory, system memory and processor threads">{hardware}</span>}
        {account?.open && (
          <button type="button" className="btn btn-quiet" onClick={() => onDialog('account')}><UserRound size={16} aria-hidden="true" />{!account.signedIn ? 'Sign in' : account.plan === 'none' ? 'Choose a plan' : 'Account'}</button>
        )}
        <button type="button" className="btn btn-quiet" onClick={() => onDialog('gpu')}>
          <Server size={16} aria-hidden="true" />{sharing ? <span className="text-accent-ink font-semibold">Sharing this GPU</span> : 'Rented GPU'}
        </button>
        <button type="button" className="btn btn-quiet px-2" onClick={onTheme} aria-label={theme === 'dark' ? 'Use the light theme' : 'Use the dark theme'}>
          {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
        </button>
      </div>
    </header>
  );
}
