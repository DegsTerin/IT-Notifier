import { useState } from 'react';
import { readPreference, savePreference } from './services/preferences';

const choices = [
  { id: 'modern', name: 'Modern', description: 'Percentage rings and expandable host details.' },
  { id: 'classic', name: 'Classic', description: 'Numeric totals and host details expanded by default.' },
  { id: 'focus', name: 'Focus', description: 'Prioritised alerts, time since first seen and checks awaiting confirmation.' },
] as const;
type Layout = typeof choices[number]['id'];
const key = 'it-notifier-layout';

export function useLayout() {
  const [layout, setLayout] = useState<Layout>(() => {
    const saved = readPreference(key);
    return choices.find(choice => choice.id === saved)?.id ?? 'modern';
  });
  const [temporary, setTemporary] = useState(false);
  function select(next: Layout) {
    setLayout(next);
    savePreference(key, next);
    setTemporary(readPreference(key) !== next);
  }
  return { layout, select, temporary };
}

export function LayoutPreference({ layout, select, temporary }: ReturnType<typeof useLayout>) {
  return <section className="detail-panel layout-preference" aria-labelledby="layout-heading">
    <h2 id="layout-heading">Dashboard layout</h2>
    <div className="layout-options" role="radiogroup" aria-labelledby="layout-heading">
      {choices.map(choice => <label key={choice.id} className="layout-option">
        <input type="radio" name="dashboard-layout" value={choice.id} checked={layout === choice.id}
          onChange={() => select(choice.id)} aria-labelledby={choice.id+'-title'} aria-describedby={choice.id+'-description'} />
        <span>
          <strong id={choice.id+'-title'}>{choice.name}</strong>
          <small id={choice.id+'-description'}>{choice.description}</small>
        </span>
      </label>)}
    </div>
    {temporary && <p role="status">Browser storage unavailable. This layout applies to this visit only.</p>}
  </section>;
}
