// Arena dimensions: 13 x 9 cells, 80px each = 1040 x 720 px
export const ARENA_COLS = 13;
export const ARENA_ROWS = 9;
export const CELL_SIZE = 80;
export const ARENA_WIDTH = ARENA_COLS * CELL_SIZE;   // 1040
export const ARENA_HEIGHT = ARENA_ROWS * CELL_SIZE;  // 720

export const WALL_THICKNESS = 6;
export const WALL_HALF_THICKNESS = WALL_THICKNESS / 2;

// Tank physics
export const TANK_RADIUS = 15;
export const TANK_BARREL_LENGTH = 22;
export const TANK_FORWARD_SPEED = 162;
export const TANK_BACKWARD_SPEED = 112;
export const TANK_TURN_SPEED = 3.7; // rad/s

// Thông số đạn thường (có thể tự chỉnh tại đây)
export const BULLET_RADIUS = 4;
export const BULLET_SPEED = 305;
export const FIRE_COOLDOWN = 0.55;      // Thời gian hồi giữa mỗi phát bắn đạn thường (giây)
export const BULLET_LIFETIME = 8.5;     // Thời gian tồn tại tối đa của đạn thường trên map (giây)
export const BULLET_MAX_BOUNCES = 8;    // Số lần nảy tường tối đa của đạn thường
export const MAX_BULLETS_PER_TANK = 5;
export const SELF_IMMUNITY_TIME = 0.16;

// Weapon & Item constants
export const ITEM_RADIUS = 14;
export const ITEM_MAX_ON_MAP = 4;
export const ITEM_SPAWN_MIN = 5.0;
export const ITEM_SPAWN_MAX = 7.0;

export const LASER_MAX_BOUNCES = 3;
export const LASER_MAX_LENGTH = 1450;
export const LASER_EFFECT_DURATION = 0.35;

export const BOMB_RADIUS = 8;
export const BOMB_SPEED = 185;
export const BOMB_FUSE = 2.2;
export const BOMB_DART_COUNT = 14;
export const BOMB_DART_RANGE = 220;
export const BOMB_DART_SPEED = 520;

export const GATLING_DURATION = 2.5;
export const GATLING_INTERVAL = 0.08;
export const GATLING_BULLET_SPEED = 370;
export const GATLING_BULLET_RADIUS = 2.8;
export const GATLING_BULLET_LIFETIME = 2.6;
export const GATLING_SPREAD = 0.14; // rad

export const SHIELD_INVULN_AFTER_BREAK = 0.4;

export const BLINK_DISTANCE = 200;

export const SHOTGUN_PELLETS = 5;
export const SHOTGUN_SPREAD_DEG = 35;
export const SHOTGUN_LIFETIME = 3.5;
export const SHOTGUN_SPEED = 325;

export const MISSILE_SPEED = 205;
export const MISSILE_TURN_SPEED = 6.5;
export const MISSILE_LIFETIME = 5.0;
export const MISSILE_RADIUS = 6;

export const SPEED_BOOST_DURATION = 6.0;
export const SPEED_BOOST_MULTIPLIER = 1.5;

export const RAILGUN_CHARGE_TIME = 0.7;
export const RAILGUN_TURN_FACTOR = 0.3; // Giảm 70% tốc độ xoay khi đang tụ năng lượng
export const RAILGUN_BEAM_WIDTH = 16;
export const RAILGUN_EFFECT_DURATION = 0.45;
export const RAILGUN_SHAKE_DURATION = 0.2;

export const FIXED_DT = 1 / 60;
export const ROUND_END_DELAY = 2.0;

// All 9 item definitions
export const ITEM_TYPES = [
  'laser',
  'bomb',
  'gatling',
  'shield',
  'blink',
  'shotgun',
  'missile',
  'speed',
  'railgun',
];

export const ITEMS_META = {
  laser: {
    id: 'laser',
    name: 'Laser',
    shortName: 'LASER',
    kind: 'weapon',
    color: '#DC2626',
    bg: '#FEF2F2',
    desc: 'Tia ngắm đỏ nảy tường 2–3 lần. Bắn tia laser tức thì, trúng là hạ gục ngay.',
  },
  bomb: {
    id: 'bomb',
    name: 'Bom Mảnh',
    shortName: 'BOM',
    kind: 'weapon',
    color: '#EA580C',
    bg: '#FFF7ED',
    desc: 'Đạn lớn nảy tường, nổ sau 2.2s (hoặc bấm bắn lần nữa) thành 14 phi tiêu xuyên tường 220px.',
  },
  gatling: {
    id: 'gatling',
    name: 'Liên Thanh',
    shortName: 'GATLING',
    kind: 'weapon',
    color: '#CA8A04',
    bg: '#FEFCE8',
    desc: 'Sấy liên thanh tự động trong 2.5 giây với tốc độ cực cao (0.08s/viên).',
  },
  shield: {
    id: 'shield',
    name: 'Khiên Năng Lượng',
    shortName: 'KHIÊN',
    kind: 'buff',
    color: '#0284C7',
    bg: '#F0F9FF',
    desc: 'Chặn 1 lần trúng đạn/laser/phi tiêu và miễn nhiễm sát thương 0.4s để thoát thân.',
  },
  blink: {
    id: 'blink',
    name: 'Dịch Chuyển',
    shortName: 'BLINK',
    kind: 'weapon',
    color: '#7C3AED',
    bg: '#F5F3FF',
    desc: 'Tốc biến tức thì 200px về phía trước, xuyên qua cả tường mê cung.',
  },
  shotgun: {
    id: 'shotgun',
    name: 'Shotgun',
    shortName: 'SHOTGUN',
    kind: 'weapon',
    color: '#0D9488',
    bg: '#F0FDFA',
    desc: 'Bắn 5 viên đạn tỏa hình quạt 35° nảy tường (tồn tại 3.5 giây).',
  },
  missile: {
    id: 'missile',
    name: 'Tên Lửa Tầm Nhiệt',
    shortName: 'MISSILE',
    kind: 'weapon',
    color: '#BE123C',
    bg: '#FFF1F2',
    desc: 'Tên lửa tự tìm đường xuyên mê cung (BFS) đuổi theo xe địch gần nhất trong 5s.',
  },
  speed: {
    id: 'speed',
    name: 'Tăng Tốc',
    shortName: 'SPEED',
    kind: 'buff',
    color: '#16A34A',
    bg: '#F0FDF4',
    desc: 'Kích hoạt ngay khi ăn: +50% tốc độ chạy và xoay trong 6 giây kèm vệt sáng.',
  },
  railgun: {
    id: 'railgun',
    name: 'Railgun',
    shortName: 'RAILGUN',
    kind: 'weapon',
    color: '#06B6D4',
    bg: '#ECFEFF',
    desc: 'Tụ năng lượng 0.7s (tia cảnh báo xuyên tường) rồi khai hỏa luồng đại bác xuyên toàn bộ mê cung.',
  },
};

export const INITIAL_PLAYERS = [
  {
    id: 'p1',
    name: 'Người chơi 1',
    color: '#EF4444', // Red
    enabled: true,
    mouseControl: false,
    keys: {
      forward: 'KeyW',
      backward: 'KeyS',
      turnLeft: 'KeyA',
      turnRight: 'KeyD',
      shoot: 'Space',
    },
  },
  {
    id: 'p2',
    name: 'Người chơi 2',
    color: '#3B82F6', // Blue
    enabled: true,
    keys: {
      forward: 'ArrowUp',
      backward: 'ArrowDown',
      turnLeft: 'ArrowLeft',
      turnRight: 'ArrowRight',
      shoot: 'KeyM',
    },
  },
  {
    id: 'p3',
    name: 'Người chơi 3',
    color: '#22C55E', // Green
    enabled: true,
    keys: {
      forward: 'KeyI',
      backward: 'KeyK',
      turnLeft: 'KeyJ',
      turnRight: 'KeyL',
      shoot: 'KeyU',
    },
  },
];

export const COLOR_SWATCHES = [
  '#EF4444', // Red
  '#3B82F6', // Blue
  '#22C55E', // Green
  '#8B5CF6', // Purple
  '#F59E0B', // Amber
  '#EC4899', // Pink
  '#06B6D4', // Cyan
  '#F97316', // Orange
];

export function mouseButtonToCode(button) {
  if (button === 0) return 'MouseLeft';
  if (button === 1) return 'MouseMiddle';
  if (button === 2) return 'MouseRight';
  return null;
}

/**
 * Formats a KeyboardEvent.code or Mouse button code into a clean human-readable label.
 */
export function formatKeyCode(code) {
  if (!code) return '—';
  if (code === 'MouseLeft') return 'Chuột trái';
  if (code === 'MouseRight') return 'Chuột phải';
  if (code === 'MouseMiddle') return 'Chuột giữa';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'Num ' + code.slice(6);
  const map = {
    Space: 'Space',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    Enter: 'Enter',
    ShiftLeft: 'L-Shift',
    ShiftRight: 'R-Shift',
    ControlLeft: 'L-Ctrl',
    ControlRight: 'R-Ctrl',
    AltLeft: 'L-Alt',
    AltRight: 'R-Alt',
    Slash: '/',
    Period: '.',
    Comma: ',',
    Semicolon: ';',
    Quote: "'",
    BracketLeft: '[',
    BracketRight: ']',
    Backslash: '\\',
    Minus: '-',
    Equal: '=',
  };
  return map[code] || code;
}
