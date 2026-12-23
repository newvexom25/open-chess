export type AcademySide = 'w' | 'b'

export interface OpeningAcademyEntry {
  id: string
  name: string
  eco: string
  side: AcademySide
  /** Legal SAN sequence from the standard starting position. */
  line: string
  description: string
}

export const OPENING_ACADEMY: readonly OpeningAcademyEntry[] = [
  { id: 'kings-gambit', name: "King's Gambit", eco: 'C30', side: 'w', line: 'e4 e5 f4 exf4 Nf3 g5 Bc4', description: 'An open, tactical fight built around rapid development and king pressure.' },
  { id: 'evans-gambit', name: 'Evans Gambit', eco: 'C51', side: 'w', line: 'e4 e5 Nf3 Nc6 Bc4 Bc5 b4 Bxb4 c3 Ba5 d4', description: 'A classic initiative gambit that aims to open lines before Black consolidates.' },
  { id: 'danish-gambit', name: 'Danish Gambit', eco: 'C21', side: 'w', line: 'e4 e5 d4 exd4 c3 dxc3 Bc4 cxb2 Bxb2', description: 'Rapid development and long diagonals in exchange for material.' },
  { id: 'scotch-gambit', name: 'Scotch Gambit', eco: 'C45', side: 'w', line: 'e4 e5 Nf3 Nc6 d4 exd4 Bc4', description: 'An open centre and active piece play create immediate tactical chances.' },
  { id: 'italian-game', name: 'Italian Game', eco: 'C50', side: 'w', line: 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d4', description: 'A central break with attacking plans against the kingside.' },
  { id: 'ruy-lopez', name: 'Ruy Lopez', eco: 'C65', side: 'w', line: 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1', description: 'Long-term pressure and flexible central expansion.' },
  { id: 'vienna-gambit', name: 'Vienna Gambit', eco: 'C25', side: 'w', line: 'e4 e5 Nc3 Nf6 f4', description: 'A direct f-pawn challenge with attacking development.' },
  { id: 'ponziani', name: 'Ponziani Opening', eco: 'C44', side: 'w', line: 'e4 e5 Nf3 Nc6 c3 d5 d4', description: 'A central space grab that can lead to sharp open positions.' },
  { id: 'smith-morra', name: 'Smith-Morra Gambit', eco: 'B21', side: 'w', line: 'e4 c5 d4 cxd4 c3 dxc3 Nxc3', description: 'A pawn sacrifice for fast development and open files against the Sicilian.' },
  { id: 'grand-prix', name: 'Grand Prix Attack', eco: 'B23', side: 'w', line: 'e4 c5 Nc3 Nc6 f4 g6 Nf3', description: 'A kingside attacking setup with space and active pieces.' },
  { id: 'center-game', name: 'Center Game', eco: 'C22', side: 'w', line: 'e4 e5 d4 exd4 Qxd4', description: 'An immediate central challenge that brings the queen out early.' },
  { id: 'four-knights-scotch', name: 'Four Knights Scotch', eco: 'C47', side: 'w', line: 'e4 e5 Nf3 Nc6 Nc3 Nf6 d4', description: 'A principled central break in a symmetrical, tactical position.' },
  { id: 'blackmar-diemer', name: 'Blackmar-Diemer Gambit', eco: 'D00', side: 'w', line: 'd4 d5 e4 dxe4 Nc3 Nf6 f3', description: 'A fast-development gambit with open lines and practical attacking chances.' },
  { id: 'staunton-gambit', name: 'Staunton Gambit', eco: 'A82', side: 'w', line: 'd4 f5 e4 fxe4 Nc3 Nf6 f3', description: 'A sharp response to the Dutch that challenges Black’s centre early.' },
  { id: 'kings-indian-attack', name: "King's Indian Attack", eco: 'A07', side: 'w', line: 'Nf3 d5 g3 Nf6 Bg2', description: 'A flexible kingside fianchetto with a later central or kingside push.' },
  { id: 'london-system', name: 'London System', eco: 'D02', side: 'w', line: 'd4 d5 Nf3 Nf6 Bf4', description: 'A reliable setup that can support a kingside initiative.' },
  { id: 'catalan', name: 'Catalan Opening', eco: 'E00', side: 'w', line: 'd4 Nf6 c4 e6 g3 d5 Bg2', description: 'Long-diagonal pressure and positional tension with attacking potential.' },
  { id: 'queens-gambit', name: "Queen's Gambit", eco: 'D30', side: 'w', line: 'd4 d5 c4 e6 Nc3', description: 'A central challenge that creates lasting pressure on Black’s position.' },
  { id: 'trompowsky', name: 'Trompowsky Attack', eco: 'A45', side: 'w', line: 'd4 Nf6 Bg5 e6 e4', description: 'An offbeat attacking setup that can disrupt Black’s normal development.' },
  { id: 'english-opening', name: 'English Opening', eco: 'A10', side: 'w', line: 'c4 e5 Nc3 Nf6 g3', description: 'Flank pressure, flexible central control and kingside fianchetto plans.' },

  { id: 'reti-opening', name: 'Réti Opening', eco: 'A04', side: 'w', line: 'Nf3 d5 c4 e6 g3 Nf6 Bg2', description: 'A flexible flank opening that pressures the centre from the wings.' },
  { id: 'nimzo-larsen', name: 'Nimzo-Larsen Attack', eco: 'A01', side: 'w', line: 'b3 d5 Bb2 Nf6 e3 e6 Nf3', description: 'A fianchetto setup that targets the centre with long-range pieces.' },
  { id: 'bird-opening', name: 'Bird Opening', eco: 'A02', side: 'w', line: 'f4 d5 Nf3 Nf6 g3 g6 Bg2', description: 'A space-gaining first move with flexible attacking plans.' },
  { id: 'vienna-game', name: 'Vienna Game', eco: 'C25', side: 'w', line: 'e4 e5 Nc3 Nf6 g3 d5 exd5 Nxd5 Bc4', description: 'A flexible development system that can build into a kingside attack.' },
  { id: 'four-knights-game', name: 'Four Knights Game', eco: 'C46', side: 'w', line: 'e4 e5 Nf3 Nc6 Nc3 Nf6 Bb5', description: 'Fast development and central control in a balanced open game.' },
  { id: 'colle-system', name: 'Colle System', eco: 'D04', side: 'w', line: 'd4 d5 Nf3 Nf6 e3 e6 Bd3', description: 'A compact setup that prepares central and kingside play.' },
  { id: 'jobava-london', name: 'Jobava London', eco: 'D00', side: 'w', line: 'd4 d5 Nc3 Nf6 Bf4', description: 'An active London variation with early piece pressure.' },
  { id: 'torre-attack', name: 'Torre Attack', eco: 'A46', side: 'w', line: 'd4 Nf6 Nf3 e6 Bg5', description: 'A pin-based setup that can lead to direct kingside plans.' },
  { id: 'veresov-attack', name: 'Veresov Attack', eco: 'D00', side: 'w', line: 'd4 Nf6 Nc3 d5 Bg5', description: 'Quick development with pressure on Black’s central pieces.' },
  { id: 'polish-opening', name: 'Polish Opening', eco: 'A00', side: 'w', line: 'b4 e5 Bb2 Bxb4 c3', description: 'An unusual flank opening that invites an imbalanced position.' },

  { id: 'sicilian-najdorf', name: 'Sicilian Najdorf', eco: 'B90', side: 'b', line: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6', description: 'A highly dynamic defence with counterplay on both wings.' },
  { id: 'sicilian-dragon', name: 'Sicilian Dragon', eco: 'B70', side: 'b', line: 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6', description: 'A sharp fianchetto system with active-piece and counterattacking ideas.' },
  { id: 'sicilian-sveshnikov', name: 'Sicilian Sveshnikov', eco: 'B33', side: 'b', line: 'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 Nf6 Nc3 e5', description: 'Dynamic imbalance, strong central play and tactical opportunities.' },
  { id: 'french-winawer', name: 'French Winawer', eco: 'C15', side: 'b', line: 'e4 e6 d4 d5 Nc3 Bb4', description: 'A combative French variation with structural imbalance and active counterplay.' },
  { id: 'french-classical', name: 'French Classical', eco: 'C11', side: 'b', line: 'e4 e6 d4 d5 Nc3 Nf6', description: 'A sturdy but active French defence with central counterattacks.' },
  { id: 'caro-kann-advance', name: 'Caro-Kann Advance', eco: 'B12', side: 'b', line: 'e4 c6 d4 d5 e5 Bf5', description: 'A solid structure with active piece development and queenside counterplay.' },
  { id: 'caro-kann-classical', name: 'Caro-Kann Classical', eco: 'B18', side: 'b', line: 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5', description: 'A sound defence that develops quickly and challenges White’s centre.' },
  { id: 'pirc-defence', name: 'Pirc Defence', eco: 'B07', side: 'b', line: 'e4 d6 d4 Nf6 Nc3 g6', description: 'A flexible hypermodern defence that invites and then attacks the centre.' },
  { id: 'modern-defence', name: 'Modern Defence', eco: 'B06', side: 'b', line: 'e4 g6 d4 Bg7 Nc3 d6', description: 'A provocative setup that keeps the centre under pressure from a distance.' },
  { id: 'scandinavian-defence', name: 'Scandinavian Defence', eco: 'B01', side: 'b', line: 'e4 d5 exd5 Qxd5 Nc3 Qa5', description: 'An immediate central challenge with active queen-side development.' },
  { id: 'alekhine-defence', name: 'Alekhine Defence', eco: 'B03', side: 'b', line: 'e4 Nf6 e5 Nd5 d4 d6', description: 'A provocative counterattacking defence that tempts White to advance.' },
  { id: 'kings-indian-defence', name: "King's Indian Defence", eco: 'E60', side: 'b', line: 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6', description: 'A fighting defence known for dynamic kingside and central breaks.' },
  { id: 'grunfeld-defence', name: 'Grünfeld Defence', eco: 'D70', side: 'b', line: 'd4 Nf6 c4 g6 Nc3 d5', description: 'A hypermodern counterattack against White’s broad centre.' },
  { id: 'nimzo-indian', name: 'Nimzo-Indian Defence', eco: 'E20', side: 'b', line: 'd4 Nf6 c4 e6 Nc3 Bb4', description: 'Active piece pressure and structural decisions from the opening.' },
  { id: 'queens-indian', name: "Queen's Indian Defence", eco: 'E12', side: 'b', line: 'd4 Nf6 c4 e6 Nf3 b6', description: 'A flexible fianchetto system with central counterplay.' },
  { id: 'benko-gambit', name: 'Benko Gambit', eco: 'A57', side: 'b', line: 'd4 Nf6 c4 c5 d5 b5', description: 'A pawn sacrifice for lasting queenside pressure and open files.' },
  { id: 'dutch-leningrad', name: 'Dutch Leningrad', eco: 'A87', side: 'b', line: 'd4 f5 c4 Nf6 Nc3 g6', description: 'An ambitious kingside setup with attacking and central-break plans.' },
  { id: 'modern-benoni', name: 'Modern Benoni', eco: 'A60', side: 'b', line: 'd4 Nf6 c4 c5 d5 e6 Nc3 exd5 cxd5 g6', description: 'An imbalanced defence with active piece play and tactical counterplay.' },
  { id: 'slav-defence', name: 'Slav Defence', eco: 'D10', side: 'b', line: 'd4 d5 c4 c6 Nc3 Nf6', description: 'A reliable structure that keeps the position flexible and counterattacking.' },
  { id: 'budapest-gambit', name: 'Budapest Gambit', eco: 'A51', side: 'b', line: 'd4 Nf6 c4 e5 dxe5 Ng4', description: 'A surprise gambit that develops rapidly and puts early pressure on White.' },

  { id: 'tarrasch-defence', name: 'Tarrasch Defence', eco: 'D32', side: 'b', line: 'd4 d5 c4 e6 Nc3 c5', description: 'An active central challenge that accepts an isolated-pawn structure for piece activity.' },
  { id: 'owens-defence', name: "Owen's Defence", eco: 'B00', side: 'b', line: 'e4 b6 d4 Bb7', description: 'A flank fianchetto that challenges White’s centre from the long diagonal.' },
  { id: 'chigorin-defence', name: 'Chigorin Defence', eco: 'D07', side: 'b', line: 'd4 d5 c4 Nc6', description: 'Active knight development that puts immediate pressure on the centre.' },
  { id: 'dutch-defence', name: 'Dutch Defence', eco: 'A80', side: 'b', line: 'd4 f5 c4 Nf6 Nc3 e6', description: 'An ambitious kingside setup that fights for space from the first move.' },
  { id: 'benoni-defence', name: 'Modern Benoni', eco: 'A60', side: 'b', line: 'd4 Nf6 c4 c5 d5 e6', description: 'An asymmetrical defence with active piece play and counterplay.' },
  { id: 'englund-gambit', name: 'Englund Gambit', eco: 'A40', side: 'b', line: 'd4 e5 dxe5 Nc6', description: 'An offbeat pawn gambit that aims for rapid development and practical chances.' },
  { id: 'latvian-gambit', name: 'Latvian Gambit', eco: 'C40', side: 'b', line: 'e4 e5 Nf3 f5', description: 'A sharp countergambit that immediately challenges White’s kingside and centre.' },
  { id: 'semi-slav', name: 'Semi-Slav Defence', eco: 'D43', side: 'b', line: 'd4 d5 c4 c6 Nf3 Nf6 Nc3 e6', description: 'A resilient centre that can lead to sharp tactical variations.' },
  { id: 'petrov-defence', name: 'Petrov Defence', eco: 'C42', side: 'b', line: 'e4 e5 Nf3 Nf6', description: 'A direct central counterattack that creates balanced development.' },
  { id: 'philidor-defence', name: 'Philidor Defence', eco: 'C41', side: 'b', line: 'e4 e5 Nf3 d6', description: 'A compact centre that supports flexible development and counterplay.' },
] as const

export function openingAcademyEntry(id: string | undefined): OpeningAcademyEntry | undefined {
  return OPENING_ACADEMY.find((entry) => entry.id === id)
}
