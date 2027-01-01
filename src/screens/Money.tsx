import { AlertTriangle, ArrowLeftRight, ChevronDown, Copy, ListFilter, MoreHorizontal, Pencil, Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { currencies, currencyName } from '../lib/api';
import { DEFAULT_SHARES, KINDS, KIND_LABEL, KIND_ONE, LEVEL_LABEL, money, normalizeShares, sharesOf, summarize, type Line } from '../lib/budget';
import { dayLong, daysBetween, phase, today } from '../lib/dates';
import { del, get, ofTrip, put, uid, useLive } from '../lib/db';
import type { Expense, Item, Kind, Trip } from '../lib/types';
import { Empty, Field, go, KIND_ICON, KindIcon, MenuButton, NumberInput, Oops, Presence, Sheet, toast, useOnce, type Entry } from '../ui/base';
import { ItemSheet, RateField, useRate } from './ItemSheet';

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

type View = 'gastos' | 'movimientos' | 'cambio';
export function MoneyTab({ trip, view, onEditTrip }: { trip: Trip; view: View; onEditTrip: () => void }) {
  const data = useLive(async () => ({ items: await ofTrip('items', trip.id), expenses: await ofTrip('expenses', trip.id) }), ['items', 'expenses'], [trip.id]);
  const [sheet, setSheet] = useState<{ what: 'gasto'; expense?: Expense } | { what: 'reparto' } | { what: 'plan'; item: Item }>();
  if (!data) return null;
  const s = summarize(trip, data.items, data.expenses);
  const c = trip.currency;
  const limit = !!trip.budget;
  const now = today();
  const daysLeft = trip.end && phase(trip.start, trip.end) !== 'pasado' ? daysBetween(trip.start! > now ? trip.start! : now, trip.end) + 1 : 0;

  return (
    <>
      {view === 'gastos' && (
        <div className="money">
          <div>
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
                  Llevas {money(s.spent, c)} de {money(trip.budget ?? 0, c)}
                  {daysLeft > 0 && s.left > 0 && `, son ${money(s.left / daysLeft, c, 0)} al día${trip.travellers > 1 ? ' para el grupo' : ''}`}
                </span>
              </>
            )}
          </div>
          {limit && <Meter spent={s.spent} ideas={s.ideas} cap={trip.budget} />}
          {(limit || s.ideas > 0) && (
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
          <div className="row-btns" style={{ marginTop: 20 }}>
            <button type="button" className="btn primary grow" onClick={() => setSheet({ what: 'gasto' })}>
              <Plus size={18} /> Apuntar gasto
            </button>
            <MenuButton
              label="Opciones de gastos"
              className="btn square"
              items={[
                { label: limit ? 'Cambiar el presupuesto' : 'Poner un presupuesto', icon: Pencil, run: onEditTrip },
                limit && { label: 'Repartirlo por categorías', icon: SlidersHorizontal, run: () => setSheet({ what: 'reparto' }) },
                { label: 'Convertir moneda', icon: ArrowLeftRight, run: () => go(`/viaje/${trip.id}/cambio`, true) },
              ]}
            >
              <MoreHorizontal size={19} />
            </MenuButton>
          </div>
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
        </div>
      )}
      {view === 'movimientos' && <History trip={trip} items={data.items} expenses={data.expenses} open={setSheet} />}
      {view === 'cambio' && <Converter base={c} />}
      <Presence>
        {sheet?.what === 'reparto' ? (
          <SharesSheet trip={trip} onClose={() => setSheet(undefined)} />
        ) : sheet?.what === 'plan' ? (
          <ItemSheet trip={trip} item={sheet.item} onClose={() => setSheet(undefined)} />
        ) : sheet ? (
          <ExpenseSheet trip={trip} expense={sheet.expense} onClose={() => setSheet(undefined)} />
        ) : null}
      </Presence>
    </>
  );
}

/** Todo lo pagado, por días: los gastos apuntados y lo que está reservado en el plan. */
function History({ trip, items, expenses, open }: { trip: Trip; items: Item[]; expenses: Expense[]; open: (s: { what: 'gasto'; expense?: Expense } | { what: 'plan'; item: Item }) => void }) {
  const c = trip.currency;
  const [kind, setKind] = useState<Kind>();
  const all = [
    ...expenses.map((e) => ({ id: e.id, kind: e.kind, title: e.title, date: e.date as string | undefined, amount: e.amount, cur: e.currency, rate: e.rate, plan: false, at: e.createdAt, open: () => open({ what: 'gasto', expense: e }) })),
    ...items.filter((i) => i.status === 'reservado' && i.price).map((i) => ({ id: i.id, kind: i.kind, title: i.title, date: i.date, amount: i.price!, cur: i.currency ?? c, rate: i.rate ?? 1, plan: true, at: i.createdAt, open: () => open({ what: 'plan', item: i }) })),
  ].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || b.at - a.at);
  const list = kind ? all.filter((h) => h.kind === kind) : all;
  const days = [...new Set(list.map((h) => h.date))];
  const kinds = KINDS.filter((k) => all.some((h) => h.kind === k));
  const total = list.reduce((n, h) => n + h.amount * h.rate, 0);
  const add = (
    <button type="button" className="btn primary" onClick={() => open({ what: 'gasto' })}>
      <Plus size={18} /> Apuntar gasto
    </button>
  );
  if (!all.length)
    return (
      <Empty emoji="🧾" title="Ningún gasto todavía">
        <p>Aquí verás los gastos que apuntes y las reservas del plan que tengan precio.</p>
        <div className="row-btns">{add}</div>
      </Empty>
    );
  return (
    <>
      <div className="bar-row">
        <MenuButton
          label={`Categoría: ${kind ? KIND_LABEL[kind] : 'Todo'}`}
          title="Enseñar"
          className="pill"
          items={[{ label: 'Todo', on: !kind, run: () => setKind(undefined) }, '-', ...kinds.map((k): Entry => ({ label: KIND_LABEL[k], icon: KIND_ICON[k], on: k === kind, run: () => setKind(k) }))]}
        >
          <ListFilter size={16} aria-hidden />
          <span className="pill-text">{kind ? KIND_LABEL[kind] : 'Todo'}</span>
          <ChevronDown size={16} aria-hidden />
        </MenuButton>
        <b className="num">{money(total, c)}</b>
      </div>
      {days.map((d) => (
        <section key={d ?? '-'} className="group">
          <h3>{d ? dayLong(d) : 'Sin día'}</h3>
          <div className="rows cards">
            {list.filter((h) => h.date === d).map((h) => (
              <button key={h.id} type="button" className="row" onClick={h.open}>
                <KindIcon kind={h.kind} />
                <span className="what">
                  <b>{h.title}</b>
                  <small>{h.plan ? 'Reserva del plan' : KIND_ONE[h.kind]}</small>
                </span>
                <span className="num amount">
                  {money(h.amount * h.rate, c)}
                  {h.cur !== c && <small>{money(h.amount, h.cur)}</small>}
                </span>
              </button>
            ))}
          </div>
        </section>
      ))}
      <div style={{ marginTop: 20 }}>{add}</div>
    </>
  );
}

function Converter({ base }: { base: string }) {
  const other = base === 'USD' ? 'EUR' : 'USD';
  const [amount, setAmount] = useState<number | undefined>(100);
  const r = useRate(other, base);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => r.load(other), [other, base]);
  return (
    <div className="card convert">
      <div className="cols price">
        <Field label="Cantidad">
          <NumberInput value={amount} onChange={setAmount} />
        </Field>
        <Field label="Moneda">
          <select value={r.cur} onChange={(e) => r.load(e.target.value)}>
            {currencies(other)
              .filter((x) => x !== base)
              .map((x) => (
                <option key={x} value={x} label={`${x} · ${currencyName(x)}`} />
              ))}
          </select>
        </Field>
      </div>
      <output className="num" aria-live="polite">
        {r.failed ? 'Sin conexión' : r.rate && amount !== undefined ? money(amount * r.rate, base) : '…'}
      </output>
      {r.rate && (
        <p className="muted small">
          1 {r.cur} = {money(r.rate, base, r.rate < 0.1 ? 4 : 2)}. Cambio orientativo de hoy.
        </p>
      )}
      {r.failed && (
        <button type="button" className="btn sm" onClick={() => r.load(r.cur)}>
          Reintentar
        </button>
      )}
    </div>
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
  const save = useOnce(async () => {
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
  });
  const remove = () => {
    void del('expenses', expense!.id);
    onClose();
    toast('Gasto eliminado', { label: 'Deshacer', run: () => void put('expenses', expense!) });
  };
  return (
    <Sheet
      title={expense ? 'Editar gasto' : 'Apuntar gasto'}
      onClose={onClose}
      menu={
        expense
          ? [
              { label: 'Duplicar', icon: Copy, run: () => (onClose(), void put('expenses', { ...expense, id: uid(), createdAt: Date.now() }).then(() => toast('Gasto duplicado'))) },
              '-',
              { label: 'Eliminar', icon: Trash2, bad: true, run: remove },
            ]
          : undefined
      }
      footer={
        <>
          {expense && (
            <button type="button" className="btn danger" onClick={remove}>
              Eliminar
            </button>
          )}
          <button type="button" className="btn primary" onClick={() => save()}>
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
        <Oops text={error} />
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
              void get('trips', trip.id).then((cur) => cur && put('trips', { ...cur, shares: n }));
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
