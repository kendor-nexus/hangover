import type { ReactNode } from 'react';
import type { IconName } from '../icons.ts';
import { useT } from '../i18n/index.tsx';
import { Card, Empty } from '../ui.tsx';

/** Empty state of a page for somebody who takes part in no weekend yet. */
export function NoWeekend({
  text,
  icon = 'calendar-days',
  children,
}: {
  text: string;
  icon?: IconName;
  children?: ReactNode;
}) {
  const t = useT();
  return (
    <Card>
      <Empty icon={icon} title={t.frame.noWeekend} text={text}>
        {children}
      </Empty>
    </Card>
  );
}
