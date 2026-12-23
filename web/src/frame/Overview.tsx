import { useEffect, useState } from 'react';
import {
  can,
  STEP_OF_STATE,
  type DestinationFinding,
  type WeekendDetail,
  type WeekendSettings,
  type WeekendState,
} from '@hangover/shared';
import { api } from '../api.ts';
import { countdown, dateLine } from '../format.ts';
import { useT } from '../i18n/index.tsx';
import { MyBalance } from '../modules/expenses/Expenses.tsx';
import { NextEntries, QuickAccess } from '../modules/program/OverviewParts.tsx';
import { WeekendPicture } from '../picture.tsx';
import { navigate } from '../router.ts';
import { Button, Card, Icon, Initials, MissingRow } from '../ui.tsx';
import { NewWeekendDialog, ShareDialog } from './WeekendDialogs.tsx';
import { NoWeekend } from './NoWeekend.tsx';
import { initialsFor, personsOf, useShell } from './shell.ts';

import type { Texts } from '../i18n/index.tsx';

type Now = { title: string; text: string; to: string; action: string };

/** «Up next» per state; steps outside the app wait for the organizers (F2.4, F2.5). */
function nowFor(state: WeekendState, settings: WeekendSettings, t: Texts['frame']): Now {
  const o = t.overview;
  const outside = (title: string, text: string): Now => ({
    title,
    text,
    to: '/planning',
    action: o.toPlanning,
  });
  switch (state) {
    case 'dates':
      return settings.datesMode === 'external'
        ? outside(o.enterDate, o.outside.dates)
        : {
            title: o.answerPoll,
            text: o.pollText,
            to: '/planning',
            action: o.toPoll,
          };
    case 'responses':
      return settings.responsesMode === 'external'
        ? outside(o.enterResponses, o.outside.responses)
        : {
            title: o.respond,
            text: o.respondText,
            to: '/planning',
            action: o.answer,
          };
    case 'destination':
      return settings.destinationMode === 'external'
        ? outside(o.enterDestination, o.outside.destination)
        : {
            title: o.findDestination,
            text: o.destinationText,
            to: '/planning',
            action: o.toDestination,
          };
    case 'organisation':
      return {
        title: o.prepareTrip,
        text: o.prepareText,
        to: '/program',
        action: o.toProgram,
      };
    case 'underway':
      return {
        title: o.underway,
        text: o.underwayText,
        to: '/program',
        action: o.toProgram,
      };
    case 'settlement':
      return {
        title: o.settle,
        text: o.settleText,
        to: '/expenses',
        action: o.toSettlement,
      };
    case 'archive':
      return {
        title: o.done,
        text: o.doneText,
        to: '/photos',
        action: o.toPhotos,
      };
  }
}

/** Why the destination finding ended without a destination, as its tab says it (F4.21). */
type NoYes = 'none' | 'given';

/** The last result per weekend survives leaving the overview, so the card does not jump on return (N8). */
const lastNoYes = new Map<string, { version: number; noYes: NoYes | null }>();

/**
 * The destination finding has ended without a destination: no destination got a yes in the
 * preliminary round, or the chosen one cannot be booked and none can move up (F4.21). It is not
 * part of the state on the device, so the overview asks the API while online and with every new
 * version of the weekend; without reception it shows the step as usual (F10.11).
 */
function useNoYes(detail: WeekendDetail | null, online: boolean): NoYes | null {
  const weekendId = detail?.id;
  const [known, setKnown] = useState<{ weekendId: string; noYes: NoYes | null } | null>(() => {
    const kept = weekendId ? lastNoYes.get(weekendId) : undefined;
    return weekendId && kept ? { weekendId, noYes: kept.noYes } : null;
  });
  const asks =
    online && detail?.state === 'destination' && detail.settings.destinationMode === 'app';
  const version = detail?.version;
  useEffect(() => {
    if (!asks || !weekendId) return;
    const kept = lastNoYes.get(weekendId);
    if (kept && kept.version === version) return;
    let alive = true;
    void api<DestinationFinding>('GET', `/api/weekends/${weekendId}/destination-finding`).then(
      (finding) => {
        if (!alive) return;
        const noYes =
          finding.stage !== 'noYes'
            ? null
            : finding.shortlist.some((d) => d.unavailableReason)
              ? 'given'
              : 'none';
        if (version !== undefined) lastNoYes.set(weekendId, { version, noYes });
        setKnown({ weekendId, noYes });
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [asks, weekendId, version]);
  const kept = weekendId ? lastNoYes.get(weekendId) : undefined;
  const applies = detail?.state === 'destination' && detail.settings.destinationMode === 'app';
  if (applies && kept && (kept.version === version || !online)) return kept.noYes;
  return asks && known && known.weekendId === weekendId ? known.noYes : null;
}

/** Overview of the chosen weekend: picture with countdown, steps, «Up next», participants (F2.5). */
export function Overview() {
  const t = useT();
  const shell = useShell();
  const { detail, today } = shell;
  const noYes = useNoYes(detail, shell.online);
  // While the first weekend loads, nothing appears that would jump away (N8).
  if (!detail && shell.current) return null;
  if (!detail) {
    const admin = can(shell.actor, 'weekend.create', null, false);
    return (
      <NoWeekend text={admin ? t.frame.overview.createFirst : t.frame.overview.waitForWeekend}>
        {admin && (
          <Button
            kind="primary"
            icon="plus"
            disabled={!shell.online}
            onClick={() => shell.openDialog(<NewWeekendDialog />)}
          >
            {t.frame.overview.newWeekend}
          </Button>
        )}
      </NoWeekend>
    );
  }
  const step = STEP_OF_STATE[detail.state];
  const o = t.frame.overview;
  const now: Now = noYes
    ? {
        title: noYes === 'given' ? o.noYes.titleGiven : o.noYes.title,
        text: can(shell.actor, 'round.manage', detail.role, false)
          ? o.noYes.organizer
          : o.noYes.others,
        to: '/planning',
        action: o.toDestination,
      }
    : nowFor(detail.state, detail.settings, t.frame);
  const dated = detail.startsOn && detail.endsOn;
  const missing = detail.missing && new Set(detail.missing);
  return (
    <>
      <div className="cover">
        <WeekendPicture id={detail.id} className="cover__picture" />
        <span className="cover__days">
          {dated ? countdown(detail.startsOn!, detail.endsOn!, today) : t.frame.dateOpen}
        </span>
        <div className="cover__text">
          <h1>{detail.title}</h1>
          <p>
            {dated
              ? dateLine(detail)
              : detail.settings.datesMode === 'app'
                ? t.frame.overview.pollRunning
                : t.frame.dateOpen}
          </p>
        </div>
      </div>
      <QuickAccess />
      <div className="ui-card">
        <ol className="steps" aria-label={t.frame.overview.steps}>
          {t.frame.steps.map((label, i) => (
            <li
              key={label}
              className={i < step ? 'done' : i === step ? 'now' : ''}
              aria-current={i === step ? 'step' : undefined}
            >
              <i>{i < step ? <Icon name="check" size={14} /> : i + 1}</i>
              {label}
            </li>
          ))}
        </ol>
      </div>
      <div className="columns columns--main">
        <div className="stack">
          <Card title={t.frame.overview.upNow}>
            <div className="stack">
              <div>
                <b>{now.title}</b>
                <p className="quiet">{now.text}</p>
              </div>
              {missing && !noYes && <MissingRow persons={personsOf(shell, missing)} />}
              <div className="button-pair">
                <Button kind="primary" onClick={() => navigate(now.to)}>
                  {now.action}
                </Button>
                <Button icon="share-2" onClick={() => shell.openDialog(<ShareDialog />)}>
                  {t.frame.overview.shareInChat}
                </Button>
              </div>
            </div>
          </Card>
          <NextEntries />
        </div>
        <div className="stack">
          <Card
            title={t.frame.overview.participants}
            right={
              <span className="ui-note">{t.frame.overview.people(detail.participants.length)}</span>
            }
          >
            <ul className="list">
              {detail.participants.map((p) => (
                <li key={p.personId}>
                  <Initials name={p.name} initials={initialsFor(shell, p.name)} />
                  <span className="center">
                    <b>{p.name}</b>
                  </span>
                  {p.role === 'organizer' && (
                    <span className="ui-badge">{t.frame.role.organizer}</span>
                  )}
                </li>
              ))}
            </ul>
          </Card>
          <MyBalance />
        </div>
      </div>
    </>
  );
}
