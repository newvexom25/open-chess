        avatar={isBot ? <BotAvatar bot={bot} size={40} /> : game.source === 'local' ? <SideAvatar side={c} /> : undefined}
      />
    )
  }

  const showBest = () => {
    if (!current?.bestUci) return
    const m = rules.play(parsed.fens[at - 1], current.bestUci)
    if (!m) return
    playMoveSound(m)
    setPlayed(m.fen)
    switchOverlay({ type: 'best', variation: { fen: m.fen, lastMove: [m.from, m.to], quality: 'best' } })
  }

  // the button is a switch: pressed while a retry is on, and pressing it again leaves the retry
  const toggleRetry = () => switchOverlay(retry ? { type: 'clear' } : { type: 'retry', phase: 'waiting' })

  const onRetryMove = async (from: string, to: string, promotion?: string) => {
    if (!current || !review) return
    const before = parsed.fens[at - 1]
    const uci = from + to + (promotion ?? '')
    const m = rules.play(before, uci)
    if (!m) return
    playMoveSound(m)
    setPlayed(m.fen)
    cancelRetry()
    const gen = retryGen.current
    const lastMove: [string, string] = [m.from, m.to]
    // the move stays on the board, locked, while the engine looks at it
    dispatch({ type: 'retry', phase: 'checking', variation: { fen: m.fen, lastMove } })
    let good = uci === current.bestUci && uci !== current.uci
    if (!good && uci !== current.uci) {
      let after: Score
      try {
        after = await source.retryScore(at, uci, m.fen)
      } catch {
        if (gen !== retryGen.current) return
        toast(t('review.retryFailed'), 'error')
        dispatch({ type: 'clear' })
        return
      }
      // the user moved on (or moved again) while the engine was thinking
      if (gen !== retryGen.current) return
      good = retryAccepted(evalBefore(review, parsed.fens, at), { fen: m.fen, lines: [], score: after }, uci, current.uci, rules.grade)
    }
    if (good) {
      play('correct')
      dispatch({ type: 'retry', phase: 'right', variation: { fen: m.fen, lastMove } })
    } else {
      play('wrong')
      dispatch({ type: 'retry', phase: 'wrong', variation: { fen: m.fen, lastMove } })
      // back to the position to try again, at the pace of the other trainers
      retryTimer.current = setTimeout(() => dispatch({ type: 'retry', phase: 'waiting' }), SNAP_BACK_DELAY)
    }
  }

  const userColor = game.userColor
  const retryable = current && BAD_QUALITIES.includes(current.quality)
  const inMoves = mode === 'moves' && !!review
  // the video draws a standard board
  const onVideo = !variant && canExportVideo() ? () => setVideoOpen(true) : undefined
  const variantName = variant ? t(`variants.v.${variant.id}.name`) : undefined
  // a retry is one move: none while the one just tried is being looked at
  const movable = retry === 'waiting' && !variation && !!current
  // a variant's letters are read with that variant's names, as during the game ("Ac4" is an archbishop)
  const spokenPiece = variant ? (letter: string) => t(pieceNameKey(letter, variant.fairy)) : undefined
  const announcement = !inMoves
    ? ''
    : current
      ? [
          `${moveNumberLabel(at, parsed.startFen, '...')} ${coachSentence(current, retry, spokenSan(current.san, t, spokenPiece), t)}`,
          coachExplanation && !retry ? coachExplanation.text : why && !retry ? describeWhy(why, t, i18n.language) : '',
        ]
          .filter(Boolean)
          .join(' ')
      : t('review.graphStart')
  // the analysis board takes the game as it is being looked at: every move, the one on screen and the board's side.
  // A position off the game's line (the best move, a retry, an engine line) goes alone
  const toAnalysis = () => {
    const q = new URLSearchParams({ orientation })
    if (variation || retry || lineView) q.set('fen', fen)
    else {
      if (parsed.startFen !== START_FEN) q.set('fen', parsed.startFen)
      q.set('moves', sans.join(' '))
      q.set('ply', String(at))
    }
    nav(`/analysis?${q}`)
  }
  // leaving drops the analysis: the effect's cleanup cancels it and stops the engine
  const cancelAnalysis = () => (previousIsInApp() ? nav(-1) : nav('/games', { replace: true }))

  return (
    <BoardLayout
      above={review ? <EvalStrip score={score} orientation={orientation} /> : undefined}
      top={orientation === 'white' ? bar('b') : bar('w')}
      bottom={orientation === 'white' ? bar('w') : bar('b')}
      evalBar={review ? <EvalBar score={score} orientation={orientation} /> : undefined}
      board={
        source.variant ? (
          <VariantPositionBoard
            rules={source.variant.rules}
            variant={source.variant.variant}
            fen={fen}
            orientation={orientation === 'white' ? 'w' : 'b'}
            lastMove={lastMove}
            slide={played === fen}
            shapes={shapes}
            highlights={highlights}
            badge={badge}
            outcome={outcome}
            movable={movable}
            onMove={onRetryMove}
          />
        ) : (
          <Board
            fen={fen}
            orientation={orientation}
            lastMove={lastMove}
            shapes={shapes}
            highlights={highlights}
            badge={badge}
            outcome={outcome}
            movable={movable ? (current.color === 'w' ? 'white' : 'black') : 'none'}
            onMove={onRetryMove}
          />
        )
      }
      side={
        <Panel className="flex flex-col overflow-hidden lg:h-full">
          <div ref={headerRef} className="flex items-center gap-2 border-b border-line px-4 py-3">
            {inMoves ? (
              <button
                className="btn btn-ghost btn-icon -ml-2"
                onClick={backToSummary}
                aria-label={t('review.backToSummary')}
                title={t('review.backToSummary')}
              >
                <CaretLeft size={20} weight="bold" />
              </button>
            ) : (
              <ChartLineUp size={20} weight="bold" className="text-accent" />
            )}
            <h1 className="text-lg font-extrabold">{t('review.title')}</h1>
            {inMoves && (
              <button
                className="btn btn-ghost btn-icon ml-auto"
                onClick={() => setMoreOpen(true)}
                aria-label={t('review.more')}
                title={t('review.more')}
                aria-haspopup="dialog"
              >
                <DotsThreeVertical size={20} weight="bold" />
              </button>
            )}
            <button
              className={`btn btn-ghost btn-icon -mr-2 ${inMoves ? '' : 'ml-auto'}`}
              onClick={flip}
              aria-label={t('common.flip')}
              title={t('common.flip')}
            >
              <ArrowsDownUp size={20} weight="bold" />
            </button>
          </div>

          {!review ? (
            <Analyzing progress={progress} failed={engineFailed} onCancel={cancelAnalysis} />
          ) : mode === 'summary' ? (
            <Summary
              game={game}
              whiteName={whiteName}
              blackName={blackName}
              moves={review.moves}
              accuracy={review.accuracy}
              userColor={userColor}
              onStart={startReview}
              curve={review.curve}
              ply={at}
              onSelect={goto}
              keyMoments={keyMoments}
              startFen={parsed.startFen}
              variant={variantName}
              onExport={exportPgn}
              onReanalyze={reanalyze}
              onVideo={onVideo}
            />
          ) : (
            <>
              <Coach
                move={current}
                why={why}
                coach={coachExplanation}
                retry={retry}
                variation={!!variation && !retry}
                onBest={showBest}
                onRetry={retryable ? toggleRetry : undefined}
                opening={game.opening}
                variant={variantName}
              />
              {!variation && !retry && (
                <EngineLines
                  rules={rules}
                  fen={parsed.fens[at]}
                  lines={positionLines}
                  missing={!review.lines}
                  picked={lineArrow}
                  step={lineStep}
                  onPick={(i) => switchOverlay({ type: 'pick', index: i })}
                  onStep={stepLine}
                  onReanalyze={reanalyze}
                />
              )}
              {/* the key-moment arrows belong to the graph, whose dots mark those moments; the move list is its own block */}
              <div className="border-b border-line px-3 py-3">
                <EvalGraph curve={review.curve} moves={review.moves} ply={at} onSelect={goto} startFen={parsed.startFen} height={64} />
                {keyMoments.length > 0 && (
                  <div className="mt-2 flex items-center gap-2 text-sm" role="group" aria-labelledby={keyLabelId}>
                    <span id={keyLabelId} className="font-semibold text-fg-3">
                      {t('review.keyMoments')}
                    </span>
                    <button
                      className="btn btn-ghost btn-icon ml-auto"
                      aria-label={t('review.prevKey')}
                      title={t('review.prevKey')}
                      disabled={!keyMoments.some((m) => m.ply < at)}
                      onClick={() => goto([...keyMoments].reverse().find((m) => m.ply < at)!.ply)}
                    >
                      <CaretLeft size={18} weight="bold" />
                    </button>
                    <button
                      className="btn btn-ghost btn-icon -mr-1"
                      aria-label={t('review.nextKey')}
                      title={t('review.nextKey')}
                      disabled={!keyMoments.some((m) => m.ply > at)}
                      onClick={() => goto(keyMoments.find((m) => m.ply > at)!.ply)}
                    >
                      <CaretRight size={18} weight="bold" />
                    </button>
                  </div>
                )}
              </div>
              <OpeningRow opening={openingAt} />
              <MoveList
                sans={sans}
                ply={at}
                onSelect={goto}
                qualities={qualities}
                {...moveNumbering(parsed.startFen)}
                className="min-h-[140px] flex-1 py-2"
              />
            </>
          )}
          {/* the move, its verdict and the coach's reason, read out as the viewed move changes */}
          <div role="status" aria-live="polite" aria-atomic className="sr-only">
            {announcement}
          </div>

          <MoveNav
            ply={at}
            total={total}
            goto={goto}
            next={
              // neutral like its neighbours: "Start review" is the one primary action of the summary
              <NavButton label={t('review.next')} onClick={() => (inMoves ? goto(at + 1) : startReview())} disabled={!review}>
                <CaretRight size={NAV_ICON} weight="bold" />
              </NavButton>
            }
            extra={
              // the analysis board is Stockfish's: it knows standard chess only
              variant ? undefined : (
                <NavButton label={t('nav.analysis')} onClick={toAnalysis}>
                  <MagnifyingGlass size={NAV_ICON} weight="bold" />
                </NavButton>
              )
            }
          />
          {/* a sheet: fixed on screen, so it can live in the panel */}
          {review && !variant && (
            <VideoExport
              open={videoOpen}
              onClose={() => setVideoOpen(false)}
              game={game}
              parsed={parsed}
              whiteName={whiteName}
              blackName={blackName}
              orientation={orientation}
            />
          )}
          {/* the summary's other actions, for the moves view */}
          <Sheet open={moreOpen} onClose={() => setMoreOpen(false)} title={t('review.more')}>
            <ReviewActions
              onExport={() => {
                setMoreOpen(false)
                exportPgn()
              }}
              onReanalyze={() => {
                setMoreOpen(false)
                void reanalyze()
              }}
              onVideo={
                onVideo &&
                (() => {
                  setMoreOpen(false)
                  onVideo()
                })
              }
            />
          </Sheet>
        </Panel>
      }
    />
  )
}

/** Normalises our own, Lichess and chess.com termination headers; `mate` is what the final position itself says. */
function endReason(termination: string | undefined, mate: boolean): string {
  const t = (termination ?? '').toLowerCase()
  if (mate || t.includes('checkmate')) return 'checkmate'
  if (t.includes('resign')) return 'resign'
  if (t.includes('time')) return 'timeout'
  return t || 'other'
}

function Analyzing({ progress, failed, onCancel }: { progress: Progress | null; failed: boolean; onCancel: () => void }) {
  const { t } = useTranslation()
  if (failed) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
        <p className="text-fg-2">{t('review.engineFailed')}</p>
        <button className="btn btn-primary" onClick={() => location.reload()}>
          {t('review.reload')}
        </button>
      </div>
    )
  }
  const eta = progress?.eta
  // rounded so the figure does not flicker from move to move
  const etaText =
    eta == null ? null : eta < 55_000 ? t('review.etaSeconds', { count: Math.max(5, Math.round(eta / 5000) * 5) }) : t('review.etaMinutes', { count: Math.round(eta / 60_000) })
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
      <div className="text-lg font-bold">{t('review.analyzing')}</div>
      <ProgressBar value={progress?.done ?? 0} max={Math.max(1, progress?.total ?? 1)} label={t('review.analyzing')} className="w-full max-w-[260px]" />
      {progress && (
        <div className="tabular text-sm text-fg-3">
          <p>{t('review.progress', { n: progress.done, total: progress.total })}</p>
          {etaText && <p>{etaText}</p>}
        </div>
      )}
      <button className="btn" onClick={onCancel}>
        {t('common.cancel')}
      </button>
    </div>
  )
}
