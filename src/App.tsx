import Peer, { type DataConnection } from 'peerjs'
import {
  ArrowLeft,
  Check,
  Copy,
  Crown,
  DoorOpen,
  Gamepad2,
  LoaderCircle,
  Music2,
  Plus,
  Sparkles,
  Users,
  Volume2,
  VolumeX,
  Wifi,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import {
  applyAction,
  createLobby,
  playerView,
  startGame,
  type Card,
  type Color,
  type GameAction,
  type GameState,
} from './game'
import { BackgroundMusic } from './music'

type Screen = 'home' | 'lobby' | 'game'
type Role = 'host' | 'client' | 'none'
type WireMessage =
  | { type: 'join'; name: string }
  | { type: 'action'; action: GameAction }
  | { type: 'state'; state: GameState }
  | { type: 'error'; message: string }

const colors: Color[] = ['red', 'blue', 'green', 'yellow']
const colorNames: Record<Color, string> = {
  red: 'Ruby',
  blue: 'Ocean',
  green: 'Mint',
  yellow: 'Sun',
}
const colorClasses: Record<Color, string> = {
  red: 'bg-[#f05a61]',
  blue: 'bg-[#4579ed]',
  green: 'bg-[#1eaa78]',
  yellow: 'bg-[#f6c745]',
}

function makeRoomCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const values = crypto.getRandomValues(new Uint8Array(6))
  return Array.from(values, (value) => alphabet[value % alphabet.length]).join('')
}

function validAction(value: unknown): value is GameAction {
  if (!value || typeof value !== 'object') return false
  const action = value as Record<string, unknown>
  if (action.type === 'draw' || action.type === 'callUno') return true
  if (action.type === 'catchUno') return typeof action.playerId === 'string'
  return action.type === 'play'
    && typeof action.cardId === 'string'
    && (action.color === undefined || colors.includes(action.color as Color))
}

function validWireMessage(value: unknown): value is WireMessage {
  if (!value || typeof value !== 'object') return false
  const message = value as Record<string, unknown>
  if (message.type === 'join') return typeof message.name === 'string'
  if (message.type === 'action') return validAction(message.action)
  if (message.type === 'error') return typeof message.message === 'string'
  return message.type === 'state' && Boolean(message.state)
}

function explainPeerError(type: string, message: string): string {
  if (type === 'peer-unavailable') {
    return 'Room not found. Ask the host to create a new room, keep the game open, and send the fresh invite.'
  }
  if (type === 'network' || type === 'server-error') {
    return 'Could not reach the multiplayer service. Check your internet connection and try again.'
  }
  return `Could not connect: ${message}`
}

function CardFace({ card, small = false }: { card: Card; small?: boolean }) {
  const isWild = card.color === 'wild'
  const label = card.value === 'draw2'
    ? '+2'
    : card.value === 'wild4'
      ? '+4'
      : card.value === 'reverse'
        ? '↺'
        : card.value === 'skip'
          ? '⊘'
          : card.value === 'wild'
            ? '✦'
            : card.value

  return (
    <span className={`card-face ${small ? 'card-face-small' : ''} ${isWild ? 'card-face-wild' : colorClasses[card.color as Color]}`}>
      <span className="card-corner">{label}</span>
      <span className="card-center">{label}</span>
      <span className="card-corner card-corner-bottom">{label}</span>
    </span>
  )
}

function PlayingCard({
  card,
  disabled,
  onClick,
}: {
  card: Card
  disabled: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={`Play ${card.value} ${card.color}`}
      className="hand-card group disabled:cursor-not-allowed disabled:opacity-55"
    >
      <CardFace card={card} />
    </button>
  )
}

function App() {
  const [screen, setScreen] = useState<Screen>('home')
  const [role, setRole] = useState<Role>('none')
  const [localPlayerId, setLocalPlayerId] = useState('')
  const [name, setName] = useState('')
  const [roomInput, setRoomInput] = useState(
    new URLSearchParams(window.location.search).get('room')?.toUpperCase() ?? '',
  )
  const [game, setGame] = useState<GameState | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [busyAction, setBusyAction] = useState<'create' | 'join' | null>(null)
  const [copied, setCopied] = useState(false)
  const [musicEnabled, setMusicEnabled] = useState(true)
  const [musicError, setMusicError] = useState('')
  const [pendingWild, setPendingWild] = useState<Card | null>(null)
  const peerRef = useRef<Peer | null>(null)
  const clientConnectionRef = useRef<DataConnection | null>(null)
  const connectionsRef = useRef(new Map<string, DataConnection>())
  const gameRef = useRef<GameState | null>(null)
  const roleRef = useRef<Role>('none')
  const localPlayerIdRef = useRef('')
  const joinTimeoutRef = useRef<number | null>(null)
  const musicRef = useRef<BackgroundMusic | null>(null)

  function clearJoinTimeout() {
    if (joinTimeoutRef.current !== null) {
      window.clearTimeout(joinTimeoutRef.current)
      joinTimeoutRef.current = null
    }
  }

  function showState(next: GameState) {
    clearJoinTimeout()
    setBusy(false)
    setBusyAction(null)
    gameRef.current = next
    const viewerId = roleRef.current === 'host' ? next.roomCode : localPlayerIdRef.current
    setGame(playerView(next, viewerId))
    setScreen(next.status === 'lobby' ? 'lobby' : 'game')
  }

  function broadcastState(next: GameState) {
    gameRef.current = next
    setGame(playerView(next, next.roomCode))
    setScreen(next.status === 'lobby' ? 'lobby' : 'game')
    for (const connection of connectionsRef.current.values()) {
      if (connection.open) {
        connection.send({ type: 'state', state: playerView(next, connection.peer) } satisfies WireMessage)
      }
    }
  }

  function closeConnection() {
    clearJoinTimeout()
    const connection = clientConnectionRef.current
    const peer = peerRef.current
    peerRef.current = null
    clientConnectionRef.current = null
    connectionsRef.current.clear()
    gameRef.current = null
    roleRef.current = 'none'
    localPlayerIdRef.current = ''
    setRole('none')
    setLocalPlayerId('')
    setBusy(false)
    setBusyAction(null)
    connection?.close()
    peer?.destroy()
  }

  useEffect(() => () => {
    peerRef.current?.destroy()
    musicRef.current?.destroy().catch((audioError: unknown) => {
      console.error('Could not stop game music cleanly.', audioError)
    })
  }, [])

  function getMusic(): BackgroundMusic {
    if (!musicRef.current) musicRef.current = new BackgroundMusic()
    return musicRef.current
  }

  function reportMusicError(audioError: unknown) {
    console.error('Could not play game music.', audioError)
    setMusicError('Music could not start. Tap Music off, then on to try again.')
  }

  function prepareMusic() {
    void getMusic().prepare().catch(reportMusicError)
  }

  function startMusic() {
    if (!musicEnabled) return
    void getMusic().start().catch(reportMusicError)
  }

  function stopMusic() {
    if (musicRef.current) void musicRef.current.stop().catch(reportMusicError)
  }

  useEffect(() => {
    const music = musicRef.current
    if (!music) return
    if (game?.status === 'playing' && musicEnabled) {
      void music.start().catch((audioError: unknown) => {
        console.error('Could not play game music.', audioError)
        setMusicError('Music could not start. Tap Music off, then on to try again.')
      })
    } else {
      void music.stop().catch((audioError: unknown) => {
        console.error('Could not stop game music.', audioError)
        setMusicError('Music could not stop. Refresh the page to reset audio.')
      })
    }
  }, [game?.status, musicEnabled])

  function toggleMusic() {
    const next = !musicEnabled
    setMusicEnabled(next)
    setMusicError('')
    if (next) {
      if (game?.status === 'playing') startMusic()
      else prepareMusic()
    } else {
      stopMusic()
    }
  }

  function createRoom() {
    const playerName = name.trim().slice(0, 18)
    if (!playerName) {
      setError('Add your name first so friends know who joined.')
      return
    }
    if (musicEnabled) prepareMusic()
    setError('')
    setBusy(true)
    setBusyAction('create')
    roleRef.current = 'host'
    setRole('host')
    const roomCode = makeRoomCode()
    localPlayerIdRef.current = roomCode
    setLocalPlayerId(roomCode)
    const peer = new Peer(roomCode)
    peerRef.current = peer

    peer.on('open', () => {
      const lobby = createLobby(roomCode, playerName)
      showState(lobby)
      setError('')
    })

    peer.on('connection', (connection) => {
      connection.on('data', (payload) => {
        if (!validWireMessage(payload)) return
        const current = gameRef.current
        if (!current) return

        if (payload.type === 'join') {
          if (current.status !== 'lobby') {
            connection.send({ type: 'error', message: 'This game has already started.' } satisfies WireMessage)
            connection.close()
            return
          }
          if (current.players.length >= 6) {
            connection.send({ type: 'error', message: 'This room is full (6 players maximum).' } satisfies WireMessage)
            connection.close()
            return
          }
          if (current.players.some((player) => player.id === connection.peer)) return
          const cleanName = payload.name.trim().slice(0, 18) || 'Player'
          connectionsRef.current.set(connection.peer, connection)
          const next = {
            ...current,
            players: [...current.players, {
              id: connection.peer,
              name: cleanName,
              hand: [],
              handCount: 0,
              unoCalled: false,
            }],
            message: `${cleanName} joined the room.`,
          }
          broadcastState(next)
          connection.send({
            type: 'state',
            state: playerView(next, connection.peer),
          } satisfies WireMessage)
          return
        }

        if (payload.type === 'action') {
          if (!connectionsRef.current.has(connection.peer)) return
          try {
            broadcastState(applyAction(current, connection.peer, payload.action))
          } catch (actionError) {
            connection.send({
              type: 'error',
              message: actionError instanceof Error ? actionError.message : 'That move could not be made.',
            } satisfies WireMessage)
          }
        }
      })

      connection.on('close', () => {
        connectionsRef.current.delete(connection.peer)
        const current = gameRef.current
        if (!current) return
        const leavingPlayer = current.players.find((player) => player.id === connection.peer)
        if (!leavingPlayer) return
        const players = current.players.filter((player) => player.id !== connection.peer)
        const removedIndex = current.players.findIndex((player) => player.id === connection.peer)
        const nextIndex = removedIndex < current.currentPlayerIndex
          ? current.currentPlayerIndex - 1
          : current.currentPlayerIndex
        const next: GameState = {
          ...current,
          players,
          currentPlayerIndex: players.length ? nextIndex % players.length : 0,
          message: `${leavingPlayer.name} left the room.`,
        }
        if (current.status === 'playing' && players.length < 2) {
          next.status = 'finished'
          next.winnerId = players[0]?.id
          next.message = players[0] ? `${players[0].name} wins — the other player left.` : 'The game ended.'
        }
        broadcastState(next)
      })
    })

    peer.on('error', (peerError) => {
      const message = peerError.type === 'unavailable-id'
        ? 'That room code was taken. Please try again.'
        : explainPeerError(peerError.type, peerError.message)
      closeConnection()
      setError(message)
    })
  }

  function joinRoom() {
    const playerName = name.trim().slice(0, 18)
    const roomCode = roomInput.trim().toUpperCase()
    if (!playerName) {
      setError('Add your name first so friends know who joined.')
      return
    }
    if (!/^[A-Z0-9]{6}$/.test(roomCode)) {
      setError('Room codes are 6 letters or numbers.')
      return
    }
    if (musicEnabled) prepareMusic()
    setError('')
    setBusy(true)
    setBusyAction('join')
    roleRef.current = 'client'
    setRole('client')
    joinTimeoutRef.current = window.setTimeout(() => {
      if (roleRef.current !== 'client' || gameRef.current) return
      closeConnection()
      setError('This is taking too long. Ask the host to create a fresh room, keep it open, and send a new invite.')
    }, 15000)
    const peer = new Peer()
    peerRef.current = peer

    peer.on('open', (peerId) => {
      localPlayerIdRef.current = peerId
      setLocalPlayerId(peerId)
      const connection = peer.connect(roomCode, { reliable: true })
      clientConnectionRef.current = connection
      connection.on('open', () => {
        connection.send({ type: 'join', name: playerName } satisfies WireMessage)
      })
      connection.on('data', (payload) => {
        if (!validWireMessage(payload)) return
        if (payload.type === 'state') {
          setError('')
          showState(payload.state)
        } else if (payload.type === 'error') {
          closeConnection()
          setError(payload.message)
        }
      })
      connection.on('error', (connectionError) => {
        const message = explainPeerError(connectionError.type, connectionError.message)
        closeConnection()
        setError(message)
      })
      connection.on('close', () => {
        if (roleRef.current === 'client') {
          clearJoinTimeout()
          roleRef.current = 'none'
          setRole('none')
          setError('The host disconnected. Ask them to start a new room.')
          setBusy(false)
          setBusyAction(null)
        }
      })
    })

    peer.on('error', (peerError) => {
      const message = explainPeerError(peerError.type, peerError.message)
      closeConnection()
      setError(message)
    })
  }

  function startRound() {
    const current = gameRef.current
    if (roleRef.current !== 'host' || !current) return
    try {
      if (musicEnabled) startMusic()
      broadcastState(startGame(current))
      setError('')
    } catch (startError) {
      setError(startError instanceof Error ? startError.message : 'Could not start the game.')
    }
  }

  function dispatch(action: GameAction) {
    if (roleRef.current === 'host') {
      const current = gameRef.current
      if (!current) return
      try {
        broadcastState(applyAction(current, localPlayerIdRef.current, action))
        setError('')
      } catch (actionError) {
        setError(actionError instanceof Error ? actionError.message : 'That move could not be made.')
      }
      return
    }
    if (clientConnectionRef.current?.open) {
      clientConnectionRef.current.send({ type: 'action', action } satisfies WireMessage)
      setError('')
    } else {
      setError('You are disconnected. Ask the host for a new room.')
    }
  }

  async function shareRoom() {
    if (!game) return
    const inviteUrl = new URL(window.location.href)
    inviteUrl.searchParams.set('room', game.roomCode)
    const shareData = { title: 'Join my card game', text: `Join my card game with code ${game.roomCode}`, url: inviteUrl.toString() }
    try {
      if (navigator.share) {
        await navigator.share(shareData)
      } else {
        await navigator.clipboard.writeText(inviteUrl.toString())
        setCopied(true)
        window.setTimeout(() => setCopied(false), 2000)
      }
    } catch (shareError) {
      if (shareError instanceof Error && shareError.name === 'AbortError') return
      setError('Could not share the invite. You can send your room code instead.')
    }
  }

  function leaveRoom() {
    closeConnection()
    setGame(null)
    setScreen('home')
    setPendingWild(null)
    setError('')
  }

  const myPlayer = game?.players.find((player) => player.id === localPlayerId)
  const isMyTurn = game?.status === 'playing'
    && game.players[game.currentPlayerIndex]?.id === localPlayerId
  const caughtPlayer = game?.players.find((player) => player.handCount === 1 && !player.unoCalled)
  const topCard = game?.discard[game.discard.length - 1]

  return (
    <main className="game-shell min-h-screen px-4 py-5 text-[#26251f] sm:px-7 sm:py-8">
      <header className="mx-auto flex max-w-6xl items-center justify-between">
        <button type="button" onClick={leaveRoom} className="brand-mark flex items-center gap-2.5">
          <span className="brand-icon"><Gamepad2 size={20} /></span>
          <span className="text-[17px] font-extrabold tracking-tight">Card Club</span>
        </button>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="music-toggle"
            onClick={toggleMusic}
            aria-pressed={musicEnabled}
            aria-label={musicEnabled ? 'Turn music off' : 'Turn music on'}
          >
            {musicEnabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
            <span>{musicEnabled ? (game?.status === 'playing' ? 'Music on' : 'Music at start') : 'Music off'}</span>
            <Music2 size={14} className="music-note" />
          </button>
          <a
            className="music-source-link"
            href="https://play.mdundo.com/artist/500840/Super-Mazembe"
            target="_blank"
            rel="noreferrer"
          >
            Kasongo
          </a>
          <span className="hidden items-center gap-2 rounded-full border border-[#e4e0d5] bg-white/70 px-3 py-1.5 text-xs font-semibold text-[#78756d] sm:inline-flex">
            <Wifi size={14} className="text-[#23a477]" />
            Plays on any phone
          </span>
        </div>
      </header>
      {musicError && <p role="alert" className="mx-auto mt-3 max-w-6xl text-right text-xs text-[#b84235]">{musicError}</p>}

      {screen === 'home' && (
        <section className="mx-auto grid min-h-[calc(100vh-95px)] max-w-6xl items-center gap-12 py-10 lg:grid-cols-[1.05fr_.95fr]">
          <div className="relative z-10">
            <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-[#e7e2d7] bg-white/75 px-4 py-2 text-sm font-semibold text-[#6d6a61]">
              <Sparkles size={16} className="text-[#e7a72b]" />
              A little friendly competition
            </div>
            <h1 className="max-w-2xl text-[clamp(3.4rem,9vw,7.3rem)] leading-[.88] font-black tracking-[-.075em]">
              Same game.<br />
              <span className="text-[#ed6856]">Any phone.</span>
            </h1>
            <p className="mt-7 max-w-lg text-lg leading-8 text-[#77746b]">
              A colorful, easy-to-learn card game for your whole crew. Invite friends on iPhone or Android and play in the browser.
            </p>
            <div className="mt-9 flex flex-wrap items-center gap-3 text-sm font-semibold text-[#77746b]">
              <span className="flex items-center gap-2"><Users size={17} /> 2–6 friends</span>
              <span className="text-[#d5cfc2]">•</span>
              <span>No app download</span>
              <span className="text-[#d5cfc2]">•</span>
              <span>Free to play</span>
            </div>
          </div>

          <div className="home-card-panel">
            <div className="decor-card decor-card-one"><span>7</span></div>
            <div className="decor-card decor-card-two"><span>↺</span></div>
            <div className="decor-card decor-card-three"><span>+2</span></div>
            <div className="relative z-10 rounded-[30px] border border-white/80 bg-white/90 p-6 shadow-[0_24px_70px_rgba(70,53,22,.12)] backdrop-blur-xl sm:p-8">
              <h2 className="text-2xl font-extrabold tracking-tight">Let’s play</h2>
              <p className="mt-1 text-sm text-[#88847b]">Pick a name your friends will recognize.</p>
              <label className="mt-6 block text-xs font-bold uppercase tracking-[.13em] text-[#868176]" htmlFor="player-name">
                Your name
              </label>
              <input
                id="player-name"
                maxLength={18}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. Alex"
                className="form-input mt-2"
                onKeyDown={(event) => {
                  if (event.key === 'Enter') createRoom()
                }}
              />
              <button type="button" onClick={createRoom} disabled={busy} className="primary-button mt-5 w-full">
                {busyAction === 'create' ? <LoaderCircle className="animate-spin" size={18} /> : <Plus size={19} />}
                {busyAction === 'create' ? 'Opening room…' : 'Create a new game'}
              </button>
              <div className="my-5 flex items-center gap-3 text-xs font-semibold text-[#aaa59b]">
                <span className="h-px flex-1 bg-[#ebe7df]" />
                OR JOIN A FRIEND
                <span className="h-px flex-1 bg-[#ebe7df]" />
              </div>
              <div className="flex gap-2">
                <input
                  aria-label="Room code"
                  maxLength={6}
                  value={roomInput}
                  onChange={(event) => setRoomInput(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                  placeholder="6-digit room code"
                  className="form-input min-w-0 text-center uppercase tracking-[.2em]"
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') joinRoom()
                  }}
                />
                <button type="button" onClick={joinRoom} disabled={busy} className="secondary-button shrink-0">
                  {busyAction === 'join'
                    ? <><LoaderCircle className="animate-spin" size={16} /> Connecting…</>
                    : <>Join <ArrowLeft className="rotate-180" size={16} /></>}
                </button>
              </div>
              {busyAction === 'join' && <p role="status" className="mt-3 text-center text-xs text-[#8b867c]">Contacting the host…</p>}
              {error && <p role="alert" className="mt-4 rounded-xl bg-[#fff0ee] px-4 py-3 text-sm font-medium text-[#c44739]">{error}</p>}
              <p className="mt-5 text-center text-xs leading-5 text-[#9a968d]">
                Inspired by classic color-matching card games. Not affiliated with or endorsed by any existing game brand.
              </p>
            </div>
          </div>
        </section>
      )}

      {screen === 'lobby' && game && (
        <section className="mx-auto max-w-4xl py-10 sm:py-16">
          <button type="button" onClick={leaveRoom} className="back-button"><ArrowLeft size={16} /> Back</button>
          <div className="mt-8 grid gap-6 md:grid-cols-[1fr_.8fr]">
            <div className="rounded-[30px] bg-white p-6 shadow-[0_20px_60px_rgba(70,53,22,.08)] sm:p-9">
              <p className="text-xs font-bold uppercase tracking-[.15em] text-[#ed6856]">Game room</p>
              <h1 className="mt-2 text-4xl font-black tracking-[-.06em]">Waiting for the crew</h1>
              <p className="mt-2 text-sm leading-6 text-[#88847b]">Send your friends this room code. They can join from any phone browser.</p>
              <div className="mt-7 flex items-center justify-between rounded-2xl bg-[#f7f5ef] px-5 py-4">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[.16em] text-[#918d83]">Room code</p>
                  <p className="mt-1 text-3xl font-black tracking-[.18em]">{game.roomCode}</p>
                </div>
                <button type="button" onClick={shareRoom} className="share-button">
                  {copied ? <Check size={17} /> : <Copy size={17} />}
                  <span>{copied ? 'Copied' : 'Invite'}</span>
                </button>
              </div>
              <div className="mt-8 flex items-center justify-between">
                <h2 className="font-bold">Players <span className="text-[#9b978e]">({game.players.length}/6)</span></h2>
                <span className="flex items-center gap-1.5 text-xs font-semibold text-[#20a477]"><span className="live-dot" /> Room is open</span>
              </div>
              <div className="mt-3 space-y-2">
                {game.players.map((player, index) => (
                  <div key={player.id} className="flex items-center justify-between rounded-2xl border border-[#f0ede6] px-4 py-3">
                    <div className="flex items-center gap-3">
                      <span className={`avatar avatar-${index % 4}`}>{player.name.slice(0, 1).toUpperCase()}</span>
                      <span className="font-semibold">{player.name}{player.id === localPlayerId ? ' (you)' : ''}</span>
                    </div>
                    {player.id === game.roomCode && <Crown size={17} className="text-[#e0a329]" />}
                  </div>
                ))}
                {game.players.length < 6 && (
                  <div className="flex items-center gap-3 rounded-2xl border border-dashed border-[#ded9ce] px-4 py-3 text-sm text-[#aaa59b]">
                    <span className="flex size-9 items-center justify-center rounded-full bg-[#f7f5ef]"><Plus size={16} /></span>
                    Waiting for a friend…
                  </div>
                )}
              </div>
              {role === 'host' ? (
                <button type="button" onClick={startRound} disabled={game.players.length < 2} className="primary-button mt-7 w-full">
                  <Sparkles size={18} /> Start game
                </button>
              ) : (
                <div className="mt-7 flex items-center justify-center gap-2 rounded-2xl bg-[#f7f5ef] py-4 text-sm font-semibold text-[#77746b]">
                  <LoaderCircle size={17} className="animate-spin text-[#ed6856]" /> Waiting for the host to start…
                </div>
              )}
              {error && <p role="alert" className="mt-4 text-sm font-medium text-[#c44739]">{error}</p>}
            </div>
            <div className="lobby-side-card">
              <div className="mini-card mini-card-red">8</div>
              <div className="mini-card mini-card-yellow">↺</div>
              <div className="mini-card mini-card-blue">+2</div>
              <div className="relative z-10 mt-44">
                <span className="rounded-full bg-white/20 px-3 py-1.5 text-xs font-bold uppercase tracking-wider">Quick rules</span>
                <h2 className="mt-4 text-3xl font-black tracking-tight">Match. Play. Win.</h2>
                <p className="mt-3 max-w-xs text-sm leading-6 text-white/75">
                  Match the color or number. Special cards shake things up. First to empty their hand wins!
                </p>
              </div>
            </div>
          </div>
        </section>
      )}

      {screen === 'game' && game && (
        <section className="mx-auto max-w-6xl py-6 sm:py-10">
          <div className="mb-5 flex items-center justify-between gap-3">
            <button type="button" onClick={leaveRoom} className="back-button"><DoorOpen size={16} /> Leave game</button>
            <div className="rounded-full border border-[#e6e1d7] bg-white px-4 py-2 text-xs font-bold tracking-[.14em]">
              ROOM {game.roomCode}
            </div>
          </div>
          <div className="game-table">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-[.16em] text-white/55">Card Club table</p>
                <p className="mt-1 text-lg font-bold">{game.status === 'finished' ? 'Round over' : game.message}</p>
              </div>
              <span className="rounded-full bg-white/15 px-3 py-2 text-xs font-semibold">
                {game.players.length} players
              </span>
            </div>

            <div className="mt-6 flex flex-wrap justify-center gap-2">
              {game.players.filter((player) => player.id !== localPlayerId).map((player, index) => {
                const isTurn = game.players[game.currentPlayerIndex]?.id === player.id
                return (
                  <div key={player.id} className={`opponent-chip ${isTurn ? 'opponent-chip-active' : ''}`}>
                    <span className={`avatar avatar-${(index + 1) % 4}`}>{player.name.slice(0, 1).toUpperCase()}</span>
                    <span className="max-w-24 truncate font-semibold">{player.name}</span>
                    <span className="hand-count">{player.handCount}</span>
                  </div>
                )
              })}
            </div>

            <div className="table-center">
              <div className="deck-stack">
                <div className="deck-card"><span>CC</span></div>
                <p>Draw<br />{game.pendingDraw ? `${game.pendingDraw} cards` : 'a card'}</p>
              </div>
              <div className="discard-area">
                {topCard && <CardFace card={topCard} />}
                <div className="mt-3 flex items-center gap-1.5">
                  <span className={`size-3 rounded-full ${colorClasses[game.activeColor]}`} />
                  <span className="text-xs font-semibold text-white/80">{colorNames[game.activeColor]}</span>
                </div>
              </div>
              <div className="turn-indicator">
                <span className="text-xs font-bold uppercase tracking-widest text-white/60">Current turn</span>
                <strong className="mt-1 text-lg">{game.players[game.currentPlayerIndex]?.name}</strong>
                {game.pendingDraw > 0 && <span className="mt-1 text-xs text-[#ffdb71]">Must draw {game.pendingDraw}</span>}
              </div>
            </div>

            {caughtPlayer && game.status === 'playing' && caughtPlayer.id !== localPlayerId && (
              <button type="button" onClick={() => dispatch({ type: 'catchUno', playerId: caughtPlayer.id })} className="catch-button">
                Catch {caughtPlayer.name} — draw 2!
              </button>
            )}

            {game.status === 'finished' ? (
              <div className="mx-auto mt-8 max-w-sm rounded-2xl bg-white/15 p-5 text-center">
                <p className="text-2xl font-black">🎉 {game.players.find((player) => player.id === game.winnerId)?.name} wins!</p>
                {role === 'host' && (
                  <button type="button" onClick={() => {
                    const current = gameRef.current
                    if (!current) return
                    broadcastState({ ...createLobby(current.roomCode, current.players[0]?.name ?? 'Host'), players: current.players.map((player) => ({ ...player, hand: [], handCount: 0, unoCalled: false })) })
                  }} className="secondary-button mt-4 bg-white">Play again <Sparkles size={16} /></button>
                )}
              </div>
            ) : (
              <div className="my-hand">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className={`avatar avatar-${Math.max(0, game.players.findIndex((player) => player.id === localPlayerId) % 4)}`}>
                      {myPlayer?.name.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="font-bold">{myPlayer?.name} <span className="text-white/60">(you)</span></span>
                    {isMyTurn && <span className="rounded-full bg-[#d9f36a] px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-[#303321]">Your turn</span>}
                  </div>
                  <div className="flex gap-2">
                    {myPlayer?.handCount === 1 && !myPlayer.unoCalled && (
                      <button type="button" onClick={() => dispatch({ type: 'callUno' })} className="uno-button">UNO!</button>
                    )}
                    <button
                      type="button"
                      onClick={() => dispatch({ type: 'draw' })}
                      disabled={!isMyTurn || game.status !== 'playing'}
                      className="draw-button"
                    >
                      <Plus size={16} /> {game.pendingDraw ? `Draw ${game.pendingDraw}` : 'Draw'}
                    </button>
                  </div>
                </div>
                <div className="hand-row">
                  {myPlayer?.hand.map((card) => (
                    <PlayingCard
                      key={card.id}
                      card={card}
                      disabled={!isMyTurn || game.pendingDraw > 0}
                      onClick={() => {
                        if (card.color === 'wild') setPendingWild(card)
                        else dispatch({ type: 'play', cardId: card.id })
                      }}
                    />
                  ))}
                  {!myPlayer?.hand.length && <p className="py-5 text-sm text-white/60">Your hand will appear here.</p>}
                </div>
              </div>
            )}
            {error && <p role="alert" className="mt-4 rounded-xl bg-[#fff0ee] px-4 py-3 text-center text-sm font-semibold text-[#b84235]">{error}</p>}
          </div>
        </section>
      )}

      {pendingWild && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#211f19]/60 p-4" role="dialog" aria-modal="true" aria-labelledby="color-title">
          <div className="w-full max-w-sm rounded-[28px] bg-white p-6 shadow-2xl">
            <h2 id="color-title" className="text-2xl font-black">Pick a color</h2>
            <p className="mt-1 text-sm text-[#89857c]">Choose the color the next player must match.</p>
            <div className="mt-5 grid grid-cols-2 gap-3">
              {colors.map((color) => (
                <button
                  type="button"
                  key={color}
                  onClick={() => {
                    dispatch({ type: 'play', cardId: pendingWild.id, color })
                    setPendingWild(null)
                  }}
                  className={`flex items-center justify-center gap-2 rounded-2xl px-4 py-4 font-bold text-white ${colorClasses[color]}`}
                >
                  <span className="size-3 rounded-full bg-white/90" /> {colorNames[color]}
                </button>
              ))}
            </div>
            <button type="button" onClick={() => setPendingWild(null)} className="mt-4 w-full rounded-xl py-3 text-sm font-semibold text-[#89857c]">Cancel</button>
          </div>
        </div>
      )}
    </main>
  )
}

export default App
