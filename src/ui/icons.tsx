/**
 * App icon set, backed by Phosphor Icons (one family for the whole app).
 * Export names are kept stable so components do not care which library is used.
 * Weights: "regular" for outline UI, "fill" for active/bold states (the Figma
 * sidebar and player use filled glyphs), "bold" where a heavier stroke reads better.
 */
import type { CSSProperties } from 'react';
import {
  SoundcloudLogo,
  YoutubeLogo,
  ArrowClockwise,
  Barbell,
  Broadcast,
  ChatCenteredText,
  Coffee,
  DotsThreeCircle,
  FastForward,
  Guitar,
  Headphones,
  Lightning,
  Microphone,
  PianoKeys,
  Rewind,
  Sparkle,
  Stack,
  VinylRecord,
  ArrowDown,
  ArrowUp,
  BookmarkSimple,
  Books,
  CaretDown,
  CaretLeft,
  CaretRight,
  Check,
  CheckCircle,
  Cloud,
  CloudSlash,
  DotsThree,
  DownloadSimple,
  Equalizer,
  Folder,
  GearSix,
  Heart,
  House,
  LinkSimple,
  ListBullets,
  MagnifyingGlass,
  MicrophoneStage,
  MoonStars,
  MusicNote,
  MusicNotes,
  Pause,
  Play,
  PlayCircle,
  Plus,
  Queue,
  Repeat,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  SpeakerHigh,
  SpeakerLow,
  SpeakerSlash,
  Sun,
  Moon,
  Trash,
  TrayArrowDown,
  Palette,
  User,
  UserCheck,
  UserPlus,
  Waveform,
  X,
  Radio,
  type Icon as PhosphorIcon,
  type IconWeight,
} from '@phosphor-icons/react';

type IconProps = { size?: number; className?: string; style?: CSSProperties };

function make(Glyph: PhosphorIcon, weight: IconWeight = 'regular') {
  return function Icon({ size = 22, className, style }: IconProps) {
    return <Glyph size={size} weight={weight} className={className} style={style} aria-hidden="true" />;
  };
}

export const IconPlay = make(Play, 'fill');
export const IconPause = make(Pause, 'fill');
/* transport: Apple's forward.fill / backward.fill double triangles */
export const IconNext = make(FastForward, 'fill');
export const IconPrev = make(Rewind, 'fill');
export const IconSkipNext = make(SkipForward, 'fill');
export const IconSkipPrev = make(SkipBack, 'fill');
export const IconShuffle = make(Shuffle, 'bold');
export const IconRepeat = make(Repeat, 'bold');
export const IconHeart = make(Heart);
export const IconHeartFill = make(Heart, 'fill');
export const IconHome = make(House);
export const IconSearch = make(MagnifyingGlass);
export const IconLibrary = make(Books);
export const IconSettings = make(SlidersHorizontal);
export const IconMore = make(DotsThree, 'bold');
export const IconPlus = make(Plus);
export const IconDownload = make(DownloadSimple);
export const IconCheck = make(Check, 'bold');
export const IconChevronDown = make(CaretDown);
export const IconChevronLeft = make(CaretLeft);
export const IconChevronRight = make(CaretRight);
export const IconLyrics = make(MicrophoneStage);
export const IconQueue = make(Queue);
export const IconMoon = make(MoonStars);
export const IconEq = make(Equalizer);
export const IconTrash = make(Trash);
export const IconImport = make(TrayArrowDown);
export const IconClose = make(X);
export const IconNote = make(MusicNote);
export const IconOffline = make(CloudSlash);
export const IconArrowUp = make(ArrowUp);
export const IconArrowDown = make(ArrowDown);
export const IconList = make(ListBullets);
export const IconRefresh = make(ArrowClockwise);
export const IconFolder = make(Folder);
export const IconLink = make(LinkSimple);
export const IconVolumeLow = make(SpeakerLow, 'fill');
export const IconVolumeHigh = make(SpeakerHigh, 'fill');
export const IconVolumeMute = make(SpeakerSlash, 'fill');
export const IconCheckCircle = make(CheckCircle, 'fill');
export const IconCloud = make(Cloud);
/* where a song comes from (track rows) */
export const IconYoutube = make(YoutubeLogo, 'fill');
export const IconSoundcloud = make(SoundcloudLogo, 'fill');

/* filled ("bold" in the Figma vuesax naming) variants for the sidebar and player */
export const IconHomeBold = make(House, 'fill');
export const IconMusicBold = make(MusicNotes, 'fill');
export const IconSearchBold = make(MagnifyingGlass, 'bold');
export const IconImportBold = make(TrayArrowDown, 'fill');
export const IconSettingBold = make(GearSix, 'fill');
export const IconEqBold = make(Equalizer, 'fill');
export const IconUserBold = make(User, 'fill');
export const IconFollow = make(UserPlus, 'bold');
export const IconPalette = make(Palette, 'fill');
export const IconFollowing = make(UserCheck, 'fill');
export const IconBookmark = make(BookmarkSimple);
export const IconBookmarkFill = make(BookmarkSimple, 'fill');
export const IconSound = make(Waveform);
export const IconPlayOutline = make(Play);
export const IconPlayCircle = make(PlayCircle);
export const IconSun = make(Sun, 'fill');
export const IconMoonFill = make(Moon, 'fill');
export const IconDownloadBold = make(DownloadSimple, 'bold');
export const IconCloudSlash = make(CloudSlash, 'fill');
export const IconRadio = make(Radio);
export const IconRadioBold = make(Radio, 'fill');

/* Apple Music style tabs and actions */
export const IconHomeTab = make(House, 'fill');
export const IconRadioTab = make(Broadcast, 'bold');
export const IconLibraryTab = make(Stack, 'fill');
export const IconSearchTab = make(MagnifyingGlass, 'bold');
export const IconLyricsBubble = make(ChatCenteredText, 'fill');
export const IconMoreCircle = make(DotsThreeCircle, 'fill');
export const IconChevronRightBold = make(CaretRight, 'bold');
export const IconChevronLeftBold = make(CaretLeft, 'bold');
export const IconChevronDownBold = make(CaretDown, 'bold');
export const IconPlaylist = make(ListBullets, 'bold');
export const IconPlusBold = make(Plus, 'bold');

/* Search categories */
export const IconGuitar = make(Guitar, 'fill');
export const IconHeadphones = make(Headphones, 'fill');
export const IconMicrophone = make(Microphone, 'fill');
export const IconPiano = make(PianoKeys, 'fill');
export const IconLightning = make(Lightning, 'fill');
export const IconCoffee = make(Coffee, 'fill');
export const IconBarbell = make(Barbell, 'fill');
export const IconVinyl = make(VinylRecord, 'fill');
export const IconSparkle = make(Sparkle, 'fill');
export const IconNotes = make(MusicNotes, 'fill');
