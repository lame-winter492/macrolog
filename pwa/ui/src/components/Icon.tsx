import { WEB_ICONS, type IconName } from './web-icons';

export function Icon(props: { name: IconName; size?: number; class?: string }) {
  const size = props.size ?? 18;
  return (
    <svg class={props.class ? `icon ${props.class}` : 'icon'} viewBox="0 0 24 24" width={size} height={size} aria-hidden="true"
      fill={props.name === 'star.fill' ? 'currentColor' : 'none'} stroke="currentColor"
      stroke-width={props.name === 'ellipsis' ? 3 : 1.9} stroke-linecap="round" stroke-linejoin="round">
      <path d={WEB_ICONS[props.name]} />
    </svg>
  );
}
