import { useRef } from 'react';

/** Tabs with the standard keyboard pattern: arrow keys, Home and End. */
export function Tabs({ tabs, selected, onSelect }) {
  const list = useRef(null);

  function onKeyDown(event) {
    const index = tabs.findIndex((tab) => tab.id === selected);
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const target = (next + tabs.length) % tabs.length;
    onSelect(tabs[target].id);
    list.current.children[target].focus();
  }

  return (
    <div className="tabs">
      <div role="tablist" aria-label="Match" ref={list} onKeyDown={onKeyDown}>
        {tabs.map((tab) => (
          <button type="button" key={tab.id} role="tab" id={`tab-${tab.id}`} aria-controls="panel"
            aria-selected={tab.id === selected} tabIndex={tab.id === selected ? 0 : -1} onClick={() => onSelect(tab.id)}>
            {tab.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="panel" aria-labelledby={`tab-${selected}`}>
        {tabs.find((tab) => tab.id === selected).panel}
      </div>
    </div>
  );
}
