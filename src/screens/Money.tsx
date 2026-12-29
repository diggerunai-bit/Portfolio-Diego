import { AlertTriangle, Plus, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { currencies } from '../lib/api';
import { DEFAULT_SHARES, KINDS, KIND_LABEL, KIND_ONE, LEVEL_LABEL, money, normalizeShares, sharesOf, summarize, type Line } from '../lib/budget';
import { dayShort, daysBetween, phase, today } from '../lib/dates';
import { del, ofTrip, put, uid, useLive } from '../lib/db';
import type { Expense, Kind, Trip } from '../lib/types';
import { Empty, Field, KindIcon, NumberInput, Sheet, toast } from '../ui/base';
import { RateField, useRate } from './ItemSheet';

function Meter({ spent, ideas, cap }: { spent: number; ideas: number; cap?: number }) {
  const top = Math.max(cap ?? 0, spent + ideas) || 1;
  const level = cap && spent > cap ? 'bad' : cap && spent + ideas > cap ? 'warn' : '';
  return (
    <div className={`meter ${level}`} aria-hidden>
      {spent > 0 && <i style={{ width: `${(spent / top) * 100}%` }} />}
      {ideas > 0 && <i className="ideas" style={{ width: `${(ideas / top) * 100}%` }} />}
    </div>
  );
}

function Row({ l, currency }: { l: Line; currency: string }) {
  const over = l.cap !== undefined && l.spent > l.cap;
  const tight = !over && l.cap !== undefined && l.spent + l.ideas > l.cap;
  return (
    <div className="meter-row">
      <div>
        <KindIcon kind={l.kind} size={15} />
        <span className="name">{KIND_LABEL[l.kind]}</span>
        <span className="fig num">
          <b>{money(l.spent, currency)}</b>
          {l.cap !== undefined && ` de ${money(l.cap, currency, 0)}`}
        </span>
      </div>
      <Meter {...l} />
      {(over || tight) && (
        <span className="small" style={{ color: over ? 'var(--bad)' : 'var(--warn)' }}>
          <AlertTriangle size={13} aria-hidden />{' '}
          {over ? `Te pasas ${money(l.spent - l.cap!, currency)}` : `Con las ideas te pasarías ${money(l.spent + l.ideas - l.cap!, currency)}`}
        </span>
      )}
    </div>
  );
}

export function MoneyTab({ trip, onEditTrip }: { trip: Trip; onEditTrip: () => void }) {
  const data = useLive(async () => ({ items: await ofTrip('items', trip.id), expenses: await ofTrip('expenses', trip.id) }), ['items', 'expenses'], [trip.id]);
  const [sheet, setSheet] = useState<'gasto' | 'reparto' | Expense>();
  if (!data) return null;
  const s = summarize(trip, data.items, data.expenses);
  const c = trip.currency;
  const now = today();
  const daysLeft = trip.end && phase(trip.start, trip.end) !== 'pasado' ? daysBetween(trip.start! > now ? trip.start! : now, trip.end) + 1 : 0;
  const booked = data.items.filter((i) => i.status === 'reservado' && i.price);
  const history = [
    ...data.expenses.map((e) => ({ id: e.id, kind: e.kind, title: e.title, date: e.date as string | undefined, amount: e.amount, cur: e.currency, rate: e.rate, expense: e as Expense | undefined, at: e.createdAt })),
    ...booked.map((i) => ({ id: i.id, kind: i.kind, title: i.title, date: i.date, amount: i.price!, cur: i.currency ?? c, rate: i.rate ?? 1, expense: undefined as Expense | undefined, at: i.createdAt })),
  ].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || b.at - a.at);

  return (
    <>
      <div className="money-hero">
        {s.left === undefined ? (
          <>
            <span className="muted">Llevas gastado</span>
            <strong>{money(s.spent, c)}</strong>
            <button type="button" className="link" style={{ justifySelf: 'start', minHeight: 32 }} onClick={onEditTrip}>
              Poner un presupuesto
            </button>
          </>
        ) : (
          <>
            <span className="muted">{s.left < 0 ? 'Te has pasado' : 'Te quedan'}</span>
            <strong style={s.left < 0 ? { color: 'var(--bad)' } : undefined}>{money(Math.abs(s.left), c)}</strong>
            <span className="muted small">
              Llevas {money(s.spent, c)} de {money(trip.budget!, c)}
              {daysLeft > 0 && s.left > 0 && `, son ${money(s.left / daysLeft, c, 0)} al día${trip.travellers > 1 ? ' para el grupo' : ''}`}
            </span>
          </>
        )}
      </div>
      {trip.budget && <Meter spent={s.spent} ideas={s.ideas} cap={trip.budget} />}
      {(trip.budget || s.ideas > 0) && (
        <div className="legend">
          <span>
            <i />
            Pagado o reservado
          </span>
          <span>
            <i className="ideas" />
            Ideas: {money(s.ideas, c)}
          </span>
        </div>
      )}
      <div className="row-btns" style={{ margin: '18px 0 0' }}>
        <button type="button" className="btn primary" onClick={() => setSheet('gasto')}>
          <Plus size={18} /> Apuntar gasto
        </button>
        {trip.budget && (
          <button type="button" className="btn" onClick={() => setSheet('reparto')}>
            <SlidersHorizontal size={17} /> Reparto
          </button>
        )}
      </div>

      <section className="section">
        <div className="section-head">
          <h2>Por categoría</h2>
        </div>
        <div className="meters">
          {s.lines.map((l) => (
            <Row key={l.kind} l={l} currency={c} />
          ))}
        </div>
      </section>

      <Converter base={c} />

      <section className="section">
        <div className="section-head">
          <h2>Movimientos</h2>
        </div>
        {history.length === 0 ? (
          <Empty emoji="🧾" title="Ningún gasto todavía">
            <p>Aquí verás los gastos que apuntes y las reservas del plan que tengan precio.</p>
          </Empty>
        ) : (
          <div className="rows">
            {history.map((h) => {
              const body = (
                <>
                  <KindIcon kind={h.kind} />
                  <span className="what">
                    <b>{h.title}</b>
                    <small>
                      {[h.date && dayShort(h.date), h.expense ? KIND_ONE[h.kind] : 'Reserva del plan'].filter(Boolean).join(' · ')}
                    </small>
                  </span>
                  <span className="num" style={{ textAlign: 'right' }}>
                    {money(h.amount * h.rate, c)}
                    {h.cur !== c && <small>{money(h.amount, h.cur)}</small>}
                  </span>
                </>
              );
              return h.expense ? (
                <button key={h.id} type="button" className="row" onClick={() => setSheet(h.expense)}>
                  {body}
                </button>
              ) : (
                <div key={h.id} className="row">
                  {body}
                </div>
              );
            })}
          </div>
        )}
      </section>
      {sheet === 'reparto' && <SharesSheet trip={trip} onClose={() => setSheet(undefined)} />}
      {sheet && sheet !== 'reparto' && <ExpenseSheet trip={trip} expense={sheet === 'gasto' ? undefined : sheet} onClose={() => setSheet(undefined)} />}
    </>
  );
}

function Converter({ base }: { base: string }) {
  const other = base === 'USD' ? 'EUR' : 'USD';
  const [amount, setAmount] = useState<number | undefined>(100);
  const [on, setOn] = useState(false);
  const r = useRate(other, base);
  if (!on)
    return (
      <button
        type="button"
        className="btn"
        style={{ marginTop: 24 }}
        onClick={() => {
          setOn(true);
          r.load(other);
        }}
      >
        Convertir moneda
      </button>
    );
  return (
    <section className="section">
      <div className="section-head">
        <h2>Convertir moneda</h2>
      </div>
      <div className="convert">
        <NumberInput aria-label="Cantidad" value={amount} onChange={setAmount} />
        <select aria-label="Moneda" value={r.cur} onChange={(e) => r.load(e.target.value)}>
          {currencies(other)
            .filter((x) => x !== base)
            .map((x) => (
              <option key={x}>{x}</option>
            ))}
        </select>
        <output className="num">{r.failed ? 'Sin conexión' : r.rate && amount !== undefined ? money(amount * r.rate, base) : '…'}</output>
      </div>
    </section>
  );
}

function ExpenseSheet({ trip, expense, onClose }: { trip: Trip; expense?: Expense; onClose: () => void }) {
  const [t, set] = useState<Partial<Expense>>(expense ?? { kind: 'comida', currency: trip.currency, date: today() });
  const r = useRate(t.currency ?? trip.currency, trip.currency, expense?.rate);
  const [error, setError] = useState('');
  const up = (p: Partial<Expense>) => {
    setError('');
    set((x) => ({ ...x, ...p }));
  };
  const save = async () => {
    if (!t.amount) return setError('Escribe el importe.');
    if (!r.rate) return setError(`Falta el cambio de ${r.cur} a ${trip.currency}.`);
    await put('expenses', {
      ...(expense ?? { id: uid(), tripId: trip.id, createdAt: Date.now() }),
      ...t,
      title: t.title?.trim() || KIND_ONE[t.kind as Kind],
      rate: r.rate,
      date: t.date || today(),
    } as Expense);
    onClose();
  };
  return (
    <Sheet
      title={expense ? 'Editar gasto' : 'Apuntar gasto'}
      onClose={onClose}
      footer={
        <>
          {expense && (
            <button
              type="button"
              className="btn danger"
              onClick={() => {
                void del('expenses', expense.id);
                onClose();
                toast('Gasto eliminado', { label: 'Deshacer', run: () => void put('expenses', expense) });
              }}
            >
              Eliminar
            </button>
          )}
          <button type="button" className="btn primary" onClick={() => void save()}>
            Guardar
          </button>
        </>
      }
    >
      <div className="form">
        <div className="cols price">
          <Field label="Importe">
            <NumberInput value={t.amount} autoFocus={!expense} placeholder="0" onChange={(amount) => up({ amount })} />
          </Field>
          <Field label="Moneda">
            <select
              value={t.currency}
              onChange={(e) => {
                up({ currency: e.target.value });
                r.load(e.target.value);
              }}
            >
              {currencies(trip.currency).map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
          </Field>
        </div>
        <RateField r={r} base={trip.currency} amount={t.amount} />
        <div className="chips" role="radiogroup" aria-label="Categoría">
          {KINDS.map((k) => (
            <button key={k} type="button" role="radio" className="chip" aria-checked={t.kind === k} onClick={() => up({ kind: k })}>
              {KIND_LABEL[k]}
            </button>
          ))}
        </div>
        <Field label="Concepto">
          <input value={t.title ?? ''} placeholder={KIND_ONE[t.kind as Kind]} onChange={(e) => up({ title: e.target.value })} />
        </Field>
        <Field label="Día">
          <input type="date" value={t.date ?? ''} onChange={(e) => up({ date: e.target.value })} />
        </Field>
        {error && (
          <p className="failed" role="alert">
            {error}
          </p>
        )}
      </div>
    </Sheet>
  );
}

function SharesSheet({ trip, onClose }: { trip: Trip; onClose: () => void }) {
  const [s, set] = useState<Record<Kind, number>>(() => normalizeShares(sharesOf(trip)));
  const n = normalizeShares(s);
  return (
    <Sheet
      title="Reparto del presupuesto"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={() => set(DEFAULT_SHARES[trip.level])}>
            Restablecer
          </button>
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              void put('trips', { ...trip, shares: n });
              onClose();
            }}
          >
            Guardar
          </button>
        </>
      }
    >
      <p className="muted small" style={{ marginBottom: 16 }}>
        Partimos de un reparto orientativo para {trip.level === 'barato' ? 'gastar lo mínimo' : `un viaje de nivel ${LEVEL_LABEL[trip.level].toLowerCase()}`}. Muévelo a tu gusto: siempre suma el total.
      </p>
      <div className="form">
        {KINDS.map((k) => (
          <label key={k} className="field">
            <span style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>{KIND_LABEL[k]}</span>
              <span className="num">
                {money((trip.budget! * n[k]) / 100, trip.currency, 0)} <span className="muted small">({Math.round(n[k])} %)</span>
              </span>
            </span>
            <input type="range" min={0} max={80} step={1} value={s[k]} onChange={(e) => set({ ...s, [k]: +e.target.value })} />
          </label>
        ))}
      </div>
    </Sheet>
  );
}
