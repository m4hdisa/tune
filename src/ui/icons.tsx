/**
 * App icon set, backed by Phosphor Icons (one family for the whole app).
 * Export names are kept stable so components do not care which library is used.
 * Weights: "regular" for outline UI, "fill" for active/bold states (the Figma
 * sidebar and player use filled glyphs), "bold" where a heavier stroke reads better.
 */
import type { CSSProperties } from 'react';
import {
  ArrowClockwise,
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
  User,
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
export const IconNext = make(SkipForward, 'fill');
export const IconPrev = make(SkipBack, 'fill');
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

/* filled ("bold" in the Figma vuesax naming) variants for the sidebar and player */
export const IconHomeBold = make(House, 'fill');
export const IconMusicBold = make(MusicNotes, 'fill');
export const IconSearchBold = make(MagnifyingGlass, 'bold');
export const IconImportBold = make(TrayArrowDown, 'fill');
export const IconSettingBold = make(GearSix, 'fill');
export const IconEqBold = make(Equalizer, 'fill');
export const IconUserBold = make(User, 'fill');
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
