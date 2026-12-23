import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  Clock,
  History as HistoryIcon,
  KeyRound,
  Plus,
  ShieldCheck,
  Sparkles,
  Trophy,
  Users,
} from 'lucide-react';
import {
  PRIZE_DESCRIPTIONS,
  PRIZE_LABELS,
  PRIZE_TYPES,
  type TicketGrid,
} from '@housie/shared';
import { PageFooter, SiteHeader } from '../components/Brand';
import { TicketCard } from '../components/TicketCard';
import { Spinner } from '../components/StatusPill';
import { useGameStore } from '../store/gameStore';
import { getCurrentSession } from '../lib/session';

const SAMPLE_GRID: TicketGrid = [
  [1, 10, null, 30, null, null, 60, null, 80],
  [null, 11, 20, null, 40, null, 61, 70, null],
  [null, null, 21, null, 41, 50, null, 71, 90],
];

const STEPS = [
  {
    title: 'Create a room or join with a code',
    text: 'The host opens a private room and shares the 6-character code. Up to 30 people can join. No accounts, no downloads.',
  },
  {
    title: 'Everyone gets one ticket',
    text: 'When the host starts, the server deals a fresh, valid 3×9 ticket to every player — the host included.',
  },
  {
    title: 'Mark numbers as they are called',
    text: 'Numbers from 1 to 90 are announced by the server, one at a time. Tap called numbers on your ticket to mark them. Tap again to undo.',
  },
  {
    title: 'Claim prizes and see results',
    text: 'Complete a prize and press Claim. The server checks your ticket against the official numbers and announces the winner live.',
  },
];

export function HomePage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const createRoom = useGameStore((s) => s.createRoom);
  const joinRoom = useGameStore((s) => s.joinRoom);
  const [tab, setTab] = useState<'create' | 'join'>(
    searchParams.get('room') ? 'join' : 'create',
  );
  const [createName, setCreateName] = useState('');
  const [joinName, setJoinName] = useState('');
  const [joinCode, setJoinCode] = useState((searchParams.get('room') ?? '').toUpperCase().slice(0, 6));
  const [busy, setBusy] = useState<'create' | 'join' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rejoin = getCurrentSession();

  const onCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setBusy('create');
    const res = await createRoom(createName);
    setBusy(null);
    if (!res.ok) {
      setError(res.error?.message ?? 'Could not create a room.');
      return;
    }
    navigate('/play');
  };

  const onJoin = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setBusy('join');
    const res = await joinRoom(joinCode, joinName);
    setBusy(null);
    if (!res.ok) {
      setError(res.error?.message ?? 'Could not join the room.');
      return;
    }
    navigate('/play');
  };

  return (
    <div id="top" className="flex min-h-screen flex-col">
      <SiteHeader />

      <main className="flex-1">
        {/* Hero */}
        <section className="mx-auto grid max-w-6xl items-center gap-10 px-4 pb-12 pt-10 sm:px-6 lg:grid-cols-[1.05fr_0.95fr] lg:pb-20 lg:pt-16">
          <div>
            <span className="eyebrow">Private multiplayer Housie</span>
            <h1 className="mt-3 font-display text-[2.6rem] font-semibold leading-[1.05] tracking-tight text-ink sm:text-6xl">
              Housie night, <span className="text-pine-600">better together.</span>
            </h1>
            <p className="mt-5 max-w-lg text-base leading-relaxed text-ink-soft sm:text-lg">
              A calm, quick and fair Housie (Tambola) table for you and your people. One private room, up to 30
              players, live numbers, live chat and prizes checked by the server the moment you claim.
            </p>
            <ul className="mt-6 flex flex-wrap gap-2">
              {[
                { Icon: Users, text: 'Up to 30 players' },
                { Icon: ShieldCheck, text: 'Server-checked prizes' },
                { Icon: Sparkles, text: 'No sign-up needed' },
                { Icon: HistoryIcon, text: 'Every round saved' },
              ].map(({ Icon, text }) => (
                <li key={text} className="pill bg-white py-1.5 text-ink ring-1 ring-line">
                  <Icon className="h-3.5 w-3.5 text-pine-600" /> {text}
                </li>
              ))}
            </ul>

            {rejoin && (
              <div className="mt-7 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gold-300 bg-gold-50 px-4 py-3.5">
                <div>
                  <p className="text-sm font-bold text-ink">You have a room waiting</p>
                  <p className="text-xs text-ink-soft">
                    Room <span className="font-bold tracking-wider text-gold-700">{rejoin.code}</span> as {rejoin.nickname}
                  </p>
                </div>
                <button type="button" onClick={() => navigate('/play')} className="btn-gold btn-sm">
                  Rejoin room <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Action card */}
          <div className="card relative overflow-hidden p-5 shadow-lift sm:p-6">
            <div className="pointer-events-none absolute -right-14 -top-16 h-48 w-48 rounded-full bg-pine-100/70 blur-2xl" />
            <div className="relative">
              <div className="grid grid-cols-2 gap-1 rounded-xl bg-paper p-1" role="tablist" aria-label="Start playing">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'create'}
                  onClick={() => {
                    setTab('create');
                    setError(null);
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-2.5 text-sm font-bold transition ${
                    tab === 'create' ? 'bg-white text-ink shadow-sm' : 'text-ink-soft hover:text-ink'
                  }`}
                >
                  <Plus className="h-4 w-4" /> Create a room
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'join'}
                  onClick={() => {
                    setTab('join');
                    setError(null);
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-2.5 text-sm font-bold transition ${
                    tab === 'join' ? 'bg-white text-ink shadow-sm' : 'text-ink-soft hover:text-ink'
                  }`}
                >
                  <KeyRound className="h-4 w-4" /> Join a room
                </button>
              </div>

              {tab === 'create' ? (
                <form onSubmit={(e) => void onCreate(e)} className="mt-5 space-y-4" noValidate>
                  <div>
                    <h2 className="font-display text-2xl font-semibold text-ink">Host a private game</h2>
                    <p className="mt-1 text-sm text-ink-soft">
                      You'll get a room code to share and a ticket of your own when the game starts.
                    </p>
                  </div>
                  <div>
                    <label className="label" htmlFor="create-nickname">
                      Your nickname
                    </label>
                    <input
                      id="create-nickname"
                      className="input"
                      value={createName}
                      onChange={(e) => setCreateName(e.target.value)}
                      placeholder="e.g. Meera"
                      maxLength={20}
                      autoComplete="nickname"
                      required
                    />
                    <p className="mt-1.5 text-xs text-ink-soft">2–20 characters. Shown to other players.</p>
                  </div>
                  {error && tab === 'create' && (
                    <p role="alert" className="rounded-xl border border-berry/25 bg-berry/5 px-3 py-2 text-sm font-semibold text-berry">
                      {error}
                    </p>
                  )}
                  <button type="submit" disabled={busy !== null || createName.trim().length < 2} className="btn-primary w-full py-3 text-base">
                    {busy === 'create' ? <Spinner className="h-5 w-5" /> : <Plus className="h-5 w-5" />}
                    Create room
                  </button>
                </form>
              ) : (
                <form onSubmit={(e) => void onJoin(e)} className="mt-5 space-y-4" noValidate>
                  <div>
                    <h2 className="font-display text-2xl font-semibold text-ink">Join with a room code</h2>
                    <p className="mt-1 text-sm text-ink-soft">Ask the host for the 6-character code shown in their lobby.</p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-[1.1fr_0.9fr]">
                    <div>
                      <label className="label" htmlFor="join-code">
                        Room code
                      </label>
                      <input
                        id="join-code"
                        className="input font-display text-lg font-semibold uppercase tracking-[0.2em] placeholder:font-sans placeholder:text-sm placeholder:normal-case placeholder:tracking-normal"
                        value={joinCode}
                        onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
                        placeholder="ABC123"
                        autoCapitalize="characters"
                        autoComplete="off"
                        spellCheck={false}
                        required
                      />
                    </div>
                    <div>
                      <label className="label" htmlFor="join-nickname">
                        Your nickname
                      </label>
                      <input
                        id="join-nickname"
                        className="input"
                        value={joinName}
                        onChange={(e) => setJoinName(e.target.value)}
                        placeholder="e.g. Arjun"
                        maxLength={20}
                        autoComplete="nickname"
                        required
                      />
                    </div>
                  </div>
                  {error && tab === 'join' && (
                    <p role="alert" className="rounded-xl border border-berry/25 bg-berry/5 px-3 py-2 text-sm font-semibold text-berry">
                      {error}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={busy !== null || joinCode.length !== 6 || joinName.trim().length < 2}
                    className="btn-primary w-full py-3 text-base"
                  >
                    {busy === 'join' ? <Spinner className="h-5 w-5" /> : <ArrowRight className="h-5 w-5" />}
                    Join room
                  </button>
                </form>
              )}

              <div className="mt-5 flex items-center gap-2 rounded-xl bg-paper/80 px-3 py-2.5 text-xs text-ink-soft">
                <Clock className="h-4 w-4 shrink-0 text-pine-600" />
                A round usually takes 5–10 minutes. Leave and rejoin any time — your seat and ticket wait for you.
              </div>
            </div>
          </div>
        </section>

        {/* How to play */}
        <section id="how-to-play" className="border-y border-line/70 bg-cream/60 py-14">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="max-w-2xl">
              <span className="eyebrow">How to play</span>
              <h2 className="mt-2 font-display text-3xl font-semibold text-ink sm:text-4xl">
                Simple to learn. Smooth to play.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-ink-soft sm:text-base">
                Housie (also called Tambola) is a numbers game. Each player gets a ticket with 15 numbers. The host
                calls numbers from 1 to 90. Mark them as they are called and finish prize patterns before anyone else.
              </p>
            </div>

            <div className="mt-8 grid gap-8 lg:grid-cols-[0.9fr_1.1fr]">
              <div>
                <TicketCard
                  grid={SAMPLE_GRID}
                  marks={[1, 10, 11, 20]}
                  called={new Set([1, 10, 11, 20, 21, 30, 41])}
                  onToggle={() => undefined}
                  title="Sample ticket"
                  subtitle="3 rows × 9 columns · 15 numbers · 5 per row"
                />
                <p className="mt-3 px-1 text-xs leading-relaxed text-ink-soft">
                  Column 1 holds 1–9, column 2 holds 10–19, and so on up to column 9 with 80–90. Every ticket is
                  generated and validated on the server before it reaches you.
                </p>
              </div>
              <ol className="space-y-4">
                {STEPS.map((step, i) => (
                  <li key={step.title} className="card-flat flex gap-4 bg-white/70 p-4 sm:p-5">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-pine-600 font-display text-lg font-semibold text-cream">
                      {i + 1}
                    </span>
                    <div>
                      <h3 className="text-base font-bold text-ink">{step.title}</h3>
                      <p className="mt-1 text-sm leading-relaxed text-ink-soft">{step.text}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        {/* Rules */}
        <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6">
          <span className="eyebrow">Rules overview</span>
          <h2 className="mt-2 font-display text-3xl font-semibold text-ink sm:text-4xl">Prizes and fair play</h2>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-ink-soft">
            The host can rename, enable or disable prizes before each round. These are the seven built-in prize types,
            each with automatic server-side checks.
          </p>

          <div className="mt-7 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {PRIZE_TYPES.map((type) => (
              <div key={type} className="card-flat bg-white/70 p-4">
                <div className="flex items-center gap-2">
                  <Trophy className="h-4 w-4 text-gold-500" />
                  <h3 className="text-sm font-bold text-ink">{PRIZE_LABELS[type]}</h3>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-ink-soft">{PRIZE_DESCRIPTIONS[type]}</p>
              </div>
            ))}
            <div className="card-flat border-pine-200 bg-pine-50/70 p-4">
              <h3 className="text-sm font-bold text-pine-800">Good to know</h3>
              <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-pine-900/80">
                <li>• Four Corners uses the leftmost and rightmost numbers of the top row and the bottom row.</li>
                <li>• One ticket per player per round. Every new round deals a fresh ticket.</li>
                <li>• Claim the moment you complete a prize. First valid claim wins unless the host allows shared winners.</li>
                <li>• Marking is just for you — the server checks your claim against its own called numbers.</li>
                <li>• A round ends when all required prizes are won, all 90 numbers are called, or the host ends it.</li>
              </ul>
            </div>
          </div>
        </section>

        {/* CTA */}
        <section className="mx-auto max-w-6xl px-4 pb-16 sm:px-6">
          <div className="relative overflow-hidden rounded-3xl bg-pine-800 px-6 py-10 text-cream sm:px-10 sm:py-12">
            <div className="pointer-events-none absolute -right-10 -top-16 h-56 w-56 rounded-full bg-gold-400/20 blur-3xl" />
            <div className="relative flex flex-col items-start justify-between gap-6 sm:flex-row sm:items-center">
              <div>
                <h2 className="font-display text-3xl font-semibold sm:text-4xl">Ready for a game?</h2>
                <p className="mt-2 max-w-md text-sm leading-relaxed text-pine-100">
                  Create a private room, share the code and start calling. Or join a friend's room with their code.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <a href="#top" className="btn-gold px-6 py-3">
                  <Plus className="h-4 w-4" /> Create a room
                </a>
                <Link to="/history" className="btn border border-pine-200/30 bg-white/10 px-5 py-3 text-cream hover:bg-white/15">
                  <HistoryIcon className="h-4 w-4" /> Past games
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <PageFooter />
    </div>
  );
}
