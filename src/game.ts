export type Color = 'red' | 'blue' | 'green' | 'yellow'
export type CardValue =
  | '0'
  | '1'
  | '2'
  | '3'
  | '4'
  | '5'
  | '6'
  | '7'
  | '8'
  | '9'
  | 'skip'
  | 'reverse'
  | 'draw2'
  | 'wild'
  | 'wild4'

export type Card = {
  id: string
  color: Color | 'wild'
  value: CardValue
}

export type Player = {
  id: string
  name: string
  hand: Card[]
  handCount: number
  unoCalled: boolean
}

export type GameState = {
  roomCode: string
  players: Player[]
  deck: Card[]
  discard: Card[]
  currentPlayerIndex: number
  direction: 1 | -1
  activeColor: Color
  pendingDraw: number
  status: 'lobby' | 'playing' | 'finished'
  winnerId?: string
  message: string
}

export type GameAction =
  | { type: 'play'; cardId: string; color?: Color }
  | { type: 'draw' }
  | { type: 'callUno' }
  | { type: 'catchUno'; playerId: string }

const colors: Color[] = ['red', 'blue', 'green', 'yellow']

function makeCard(color: Card['color'], value: CardValue): Card {
  return { id: crypto.randomUUID(), color, value }
}

function shuffle(cards: Card[]): Card[] {
  const shuffled = [...cards]
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1))
    ;[shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]]
  }
  return shuffled
}

function createDeck(): Card[] {
  const deck: Card[] = []
  for (const color of colors) {
    deck.push(makeCard(color, '0'))
    for (const value of ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const) {
      deck.push(makeCard(color, value), makeCard(color, value))
    }
    for (const value of ['skip', 'reverse', 'draw2'] as const) {
      deck.push(makeCard(color, value), makeCard(color, value))
    }
  }
  for (let index = 0; index < 4; index += 1) {
    deck.push(makeCard('wild', 'wild'), makeCard('wild', 'wild4'))
  }
  return shuffle(deck)
}

export function createLobby(roomCode: string, hostName: string): GameState {
  return {
    roomCode,
    players: [{
      id: roomCode,
      name: hostName,
      hand: [],
      handCount: 0,
      unoCalled: false,
    }],
    deck: [],
    discard: [],
    currentPlayerIndex: 0,
    direction: 1,
    activeColor: 'red',
    pendingDraw: 0,
    status: 'lobby',
    message: 'Waiting for friends to join.',
  }
}

export function startGame(lobby: GameState): GameState {
  if (lobby.status !== 'lobby' || lobby.players.length < 2) {
    throw new Error('You need at least two players to start.')
  }

  const state = structuredClone(lobby)
  let deck = createDeck()
  state.players = state.players.map((player) => {
    const hand = deck.splice(0, 7)
    return { ...player, hand, handCount: hand.length, unoCalled: false }
  })

  let openingCard = deck.findIndex((card) => colors.includes(card.color as Color) && !Number.isNaN(Number(card.value)))
  if (openingCard < 0) openingCard = 0
  const [firstCard] = deck.splice(openingCard, 1)
  state.deck = deck
  state.discard = [firstCard]
  state.activeColor = firstCard.color as Color
  state.currentPlayerIndex = 0
  state.direction = 1
  state.pendingDraw = 0
  state.status = 'playing'
  state.message = `${state.players[0].name} goes first.`
  return state
}

function drawCards(state: GameState, player: Player, count: number): void {
  for (let index = 0; index < count; index += 1) {
    if (state.deck.length === 0 && state.discard.length > 1) {
      const topCard = state.discard[state.discard.length - 1]
      state.deck = shuffle(state.discard.slice(0, -1))
      state.discard = [topCard]
    }
    const card = state.deck.pop()
    if (card) player.hand.push(card)
  }
  player.handCount = player.hand.length
}

function advanceTurn(state: GameState, steps = 1): void {
  const total = state.players.length
  state.currentPlayerIndex =
    (state.currentPlayerIndex + state.direction * steps + total * steps) % total
}

export function applyAction(
  current: GameState,
  actorId: string,
  action: GameAction,
): GameState {
  const state = structuredClone(current)
  const playerIndex = state.players.findIndex((player) => player.id === actorId)
  if (playerIndex < 0) throw new Error('That player is no longer in the room.')
  const player = state.players[playerIndex]

  if (action.type === 'callUno') {
    if (player.hand.length !== 1) throw new Error('Call out when you have one card left.')
    player.unoCalled = true
    state.message = `${player.name} called out!`
    return state
  }

  if (action.type === 'catchUno') {
    const target = state.players.find((candidate) => candidate.id === action.playerId)
    if (!target || target.hand.length !== 1 || target.unoCalled) {
      throw new Error('Too late — that player is safe.')
    }
    drawCards(state, target, 2)
    state.message = `${target.name} was caught and draws 2.`
    return state
  }

  if (state.status !== 'playing' || playerIndex !== state.currentPlayerIndex) {
    throw new Error('Wait for your turn.')
  }

  if (action.type === 'draw') {
    const drawn = state.pendingDraw || 1
    drawCards(state, player, drawn)
    const turnSteps = state.pendingDraw > 0 ? 2 : 1
    state.pendingDraw = 0
    player.unoCalled = false
    advanceTurn(state, turnSteps)
    state.message = drawn > 1
      ? `${player.name} draws ${drawn} cards.`
      : `${player.name} draws a card.`
    return state
  }

  const cardIndex = player.hand.findIndex((card) => card.id === action.cardId)
  if (cardIndex < 0) throw new Error('That card is not in your hand.')
  const card = player.hand[cardIndex]
  if (state.pendingDraw > 0) throw new Error('Draw the penalty cards before your turn.')
  const topCard = state.discard[state.discard.length - 1]
  const canPlay =
    card.color === 'wild' ||
    card.color === state.activeColor ||
    card.value === topCard.value
  if (!canPlay) throw new Error('Play a matching color, number, or wild card.')
  if (card.color === 'wild' && !action.color) throw new Error('Choose a color for your wild card.')

  player.hand.splice(cardIndex, 1)
  player.handCount = player.hand.length
  player.unoCalled = false
  state.discard.push(card)
  state.activeColor = card.color === 'wild' ? action.color! : card.color

  if (player.hand.length === 0) {
    state.status = 'finished'
    state.winnerId = player.id
    state.message = `${player.name} wins!`
    return state
  }

  if (player.hand.length === 1) {
    state.message = `${player.name} has one card left — call out!`
  } else {
    state.message = `${player.name} played ${card.value === 'wild' ? 'a wild card' : card.value}.`
  }

  if (card.value === 'skip') {
    advanceTurn(state, 2)
    state.message = `${player.name} skipped the next player.`
  } else if (card.value === 'reverse') {
    if (state.players.length === 2) {
      state.currentPlayerIndex = playerIndex
    } else {
      state.direction = state.direction === 1 ? -1 : 1
      advanceTurn(state)
    }
    state.message = `${player.name} reversed the direction.`
  } else if (card.value === 'draw2' || card.value === 'wild4') {
    state.pendingDraw = card.value === 'draw2' ? 2 : 4
    advanceTurn(state)
    state.message = `${player.name} played a draw ${state.pendingDraw}.`
  } else {
    advanceTurn(state)
  }
  return state
}

export function playerView(state: GameState, viewerId: string): GameState {
  return {
    ...state,
    players: state.players.map((player) => ({
      ...player,
      hand: player.id === viewerId ? player.hand : [],
    })),
  }
}
