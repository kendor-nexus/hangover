import { Final } from './Final.tsx';
import { Picks } from './Picks.tsx';
import { Preliminary } from './Preliminary.tsx';
import type { RoundProps } from './RoundParts.tsx';

/** The running round in the view of its kind (F4.3, F4.5, F4.17, F4.18). */
export function Vote(props: RoundProps) {
  if (props.round.kind === 'preliminary') return <Preliminary {...props} />;
  if (props.round.kind === 'final') return <Final {...props} />;
  return <Picks {...props} />;
}
