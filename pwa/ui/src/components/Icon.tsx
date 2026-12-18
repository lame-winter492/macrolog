import { WEB_ICONS, type IconName } from './web-icons';

export function Icon(props: { name: IconName; size?: number; class?: string }) {
  const size = props.size ?? 18;
  return (
    <svg class={props.class ? `icon ${props.class}` : 'icon'} viewBox="0 0 256 256" width={size} height={size} aria-hidden="true"
      fill="currentColor">
      <path d={WEB_ICONS[props.name]} />
    </svg>
  );
}
