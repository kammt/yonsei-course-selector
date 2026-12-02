import { useEffect, useRef } from 'react';
import { CourseDetail } from './components/CourseDetail';
import { FilterBar } from './components/FilterBar';
import { Header } from './components/Header';
import { PlanPanel } from './components/PlanPanel';
import { Results } from './components/Results';
import { SourceBar } from './components/SourceBar';
import { cx } from './components/ui';
import { useApp } from './store/app';

let started = false;

export function App() {
  const planOpen = useApp((s) => s.planOpen);
  const setPlanOpen = useApp((s) => s.setPlanOpen);
  const asideRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (started) return;
    started = true;
    void useApp.getState().init();
  }, []);

  // Slide-over behaviour on narrow screens: Escape closes it, focus moves into it.
  useEffect(() => {
    if (!planOpen) return;
    asideRef.current?.querySelector<HTMLElement>('[data-testid="close-plan"]')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) setPlanOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [planOpen, setPlanOpen]);

  return (
    <div className="flex h-full min-w-0 flex-col">
      <Header />
      <div className="flex min-h-0 flex-1">
        <main className="flex min-w-0 flex-1 flex-col">
          <SourceBar />
          <FilterBar />
          <Results />
        </main>
        {planOpen && <div className="fixed inset-0 z-40 bg-scrim plan:hidden" aria-hidden data-testid="plan-scrim" onClick={() => setPlanOpen(false)} />}
        <aside
          ref={asideRef}
          aria-label="My plan"
          className={cx(
            'shrink-0 border-l border-line',
            'plan:block plan:w-(--plan-w)',
            'max-plan:sheet-in max-plan:fixed max-plan:inset-y-0 max-plan:right-0 max-plan:z-50 max-plan:w-[min(500px,100vw)] max-plan:shadow-pop',
            planOpen ? 'max-plan:block' : 'max-plan:hidden',
          )}
        >
          <PlanPanel />
        </aside>
      </div>
      <CourseDetail />
    </div>
  );
}
