import {
  Award,
  Coins,
  Crown,
  Flame,
  Gift,
  Infinity as InfinityIcon,
  Layers,
  Play,
  Settings,
  ShoppingBag,
  Star,
  Timer,
  Trophy,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { GamePlayView } from './components/GamePlayView';
import { LevelSelectScreen } from './components/LevelSelectScreen';
import {
  AchievementsScreen,
  DailyRewardsScreen,
  LeaderboardScreen,
  SettingsScreen,
} from './components/ModalsAndScreens';
import { ShopScreen } from './components/ShopScreen';
import { StickmanPreview } from './components/StickmanPreview';
import { soundEngine } from './game/audio';
import { ABILITIES, ACHIEVEMENTS, getBiomeForLevel, SKINS } from './game/catalog';
import {
  buyOrEquipAbility,
  buyOrEquipSkin,
  canClaimDailyReward,
  claimAchievement,
  claimDailyReward,
  loadSaveData,
  persistSaveData,
  recalculateSummaryStats,
  resetSaveData,
  upgradePowerUp,
  upsertLeaderboardRecord,
} from './game/save';
import {
  AbilityId,
  GameMode,
  GameSettings,
  PowerUpType,
  RunSummary,
  SaveData,
  ScreenState,
} from './game/types';

export default function App() {
  const [save, setSave] = useState<SaveData>(() => loadSaveData());
  const [screen, setScreen] = useState<ScreenState>('HOME');
  const [activeMode, setActiveMode] = useState<GameMode>('story');
  const [activeLevel, setActiveLevel] = useState<number>(() => save.lastPlayedLevel || 1);
  const [levelSelectInitialMode, setLevelSelectInitialMode] = useState<GameMode>('story');
  const [toast, setToast] = useState<string | null>(null);
  const [stickmanTapCount, setStickmanTapCount] = useState(0);

  // Sync audio volumes with settings
  useEffect(() => {
    soundEngine.setVolumes(save.settings.musicVolume, save.settings.sfxVolume);
  }, [save.settings.musicVolume, save.settings.sfxVolume]);

  // Unlock WebAudio on first pointer/key interaction
  useEffect(() => {
    const unlock = () => {
      soundEngine.unlock();
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
  }, []);

  const launchGame = useCallback((mode: GameMode, level: number) => {
    soundEngine.unlock();
    soundEngine.playClick();
    setActiveMode(mode);
    setActiveLevel(level);
    setSave((prev) => {
      const updated = {
        ...prev,
        lastPlayedLevel: mode === 'story' ? level : prev.lastPlayedLevel,
      };
      persistSaveData(updated);
      return updated;
    });
    setScreen('PLAYING');
  }, []);

  const handleRunComplete = useCallback((summary: RunSummary) => {
    setSave((prev) => {
      let updated: SaveData = {
        ...prev,
        coins: prev.coins + summary.rewardCoins,
        stats: {
          ...prev.stats,
          totalCoinsEarned: prev.stats.totalCoinsEarned + summary.rewardCoins,
          bossesDefeated: prev.stats.bossesDefeated + (summary.bossDefeated ? 1 : 0),
          timeChallengesWon:
            prev.stats.timeChallengesWon +
            (summary.mode === 'time_challenge' && summary.won ? 1 : 0),
          endlessBestMeters:
            summary.mode === 'endless'
              ? Math.max(prev.stats.endlessBestMeters, summary.distanceMeters)
              : prev.stats.endlessBestMeters,
          survivalBestWave:
            summary.mode === 'survival'
              ? Math.max(prev.stats.survivalBestWave, summary.survivalWave)
              : prev.stats.survivalBestWave,
        },
      };

      if (summary.mode === 'story' && summary.won) {
        const existing = prev.levelProgress[summary.levelNumber];
        const allCoins =
          Boolean(existing?.allCoinsCollected) ||
          (summary.totalCoins > 0 && summary.coinsCollected >= summary.totalCoins);
        const bestStars = Math.max(existing?.stars ?? 0, summary.starsEarned) as 0 | 1 | 2 | 3;
        const bestTime =
          existing?.bestTime !== null && existing?.bestTime !== undefined
            ? Math.min(existing.bestTime, summary.elapsed)
            : summary.elapsed;

        const nextUnlocked = Math.min(
          100,
          Math.max(prev.highestUnlockedLevel, summary.levelNumber + 1)
        );

        updated = {
          ...updated,
          highestUnlockedLevel: nextUnlocked,
          lastPlayedLevel: summary.unlockedNextLevel ?? summary.levelNumber,
          levelProgress: {
            ...updated.levelProgress,
            [summary.levelNumber]: {
              unlocked: true,
              completed: true,
              stars: bestStars,
              bestTime,
              bestCoins: Math.max(existing?.bestCoins ?? 0, summary.coinsCollected),
              totalCoins: summary.totalCoins,
              allCoinsCollected: allCoins,
            },
            ...(summary.unlockedNextLevel
              ? {
                  [summary.unlockedNextLevel]: updated.levelProgress[summary.unlockedNextLevel] ?? {
                    unlocked: true,
                    completed: false,
                    stars: 0,
                    bestTime: null,
                    bestCoins: 0,
                    totalCoins: 0,
                    allCoinsCollected: false,
                  },
                }
              : {}),
          },
        };
      }

      if (summary.mode === 'endless' && summary.distanceMeters > 0) {
        updated = upsertLeaderboardRecord(
          updated,
          'endless',
          summary.distanceMeters,
          `${summary.distanceMeters.toLocaleString()}m`
        );
      } else if (summary.mode === 'survival') {
        updated = upsertLeaderboardRecord(
          updated,
          'survival',
          summary.survivalWave,
          `Wave ${summary.survivalWave}`
        );
      } else if (summary.mode === 'time_challenge' && summary.won) {
        updated = upsertLeaderboardRecord(
          updated,
          'time_challenge',
          updated.stats.timeChallengesWon,
          `${updated.stats.timeChallengesWon} Wins`
        );
      }

      updated = recalculateSummaryStats(updated);
      persistSaveData(updated);
      return updated;
    });
  }, []);

  const handleRelicFound = useCallback(
    (relicId: string, label: string) => {
      setSave((prev) => {
        if (prev.discoveredSecrets.includes(relicId)) return prev;
        const updated: SaveData = {
          ...prev,
          discoveredSecrets: [...prev.discoveredSecrets, relicId],
          stats: {
            ...prev.stats,
            secretsFound: prev.discoveredSecrets.length + 1,
          },
        };
        persistSaveData(updated);
        return updated;
      });
      showToast(`Secret Discovered: ${label} (+100 Coins)`);
    },
    [showToast]
  );

  const handleStatIncrement = useCallback(
    (delta: { jumps?: number; slides?: number; enemies?: number; deaths?: number }) => {
      setSave((prev) => {
        const updated: SaveData = {
          ...prev,
          stats: {
            ...prev.stats,
            totalJumps: prev.stats.totalJumps + (delta.jumps ?? 0),
            totalSlides: prev.stats.totalSlides + (delta.slides ?? 0),
            enemiesDefeated: prev.stats.enemiesDefeated + (delta.enemies ?? 0),
            deaths: prev.stats.deaths + (delta.deaths ?? 0),
          },
        };
        persistSaveData(updated);
        return updated;
      });
    },
    []
  );

  const handleStickmanEasterEgg = () => {
    const next = stickmanTapCount + 1;
    setStickmanTapCount(next);
    if (next === 5 && !save.discoveredSecrets.includes('easter_egg_home_shadow')) {
      soundEngine.playVictory();
      setSave((prev) => {
        const updated: SaveData = {
          ...prev,
          coins: prev.coins + 150,
          discoveredSecrets: [...prev.discoveredSecrets, 'easter_egg_home_shadow'],
          stats: {
            ...prev.stats,
            totalCoinsEarned: prev.stats.totalCoinsEarned + 150,
            secretsFound: prev.discoveredSecrets.length + 1,
          },
        };
        persistSaveData(updated);
        return updated;
      });
      showToast('Easter Egg Unlocked: Shadow Awakening (+150 Coins)');
    } else {
      soundEngine.playClick();
    }
  };

  // Count claimable achievements
  const claimableAchievements = ACHIEVEMENTS.filter(
    (a) => !save.achievementsClaimed.includes(a.id) && (save.stats[a.statKey] as number) >= a.target
  ).length;
  const dailyAvailable = canClaimDailyReward(save);

  const equippedSkin = SKINS.find((s) => s.id === save.selectedSkin) ?? SKINS[0];
  const equippedAbility = ABILITIES.find((a) => a.id === save.selectedAbility) ?? ABILITIES[0];
  const continueLevel = Math.min(100, save.highestUnlockedLevel);
  const continueBiome = getBiomeForLevel(continueLevel);

  if (screen === 'PLAYING') {
    return (
      <div className="h-screen w-screen overflow-hidden">
        <GamePlayView
          mode={activeMode}
          levelNumber={activeLevel}
          save={save}
          onRunComplete={handleRunComplete}
          onRelicFound={handleRelicFound}
          onStatIncrement={handleStatIncrement}
          onNextLevel={(nextLvl) => launchGame('story', nextLvl)}
          onExitToMenu={() => setScreen('HOME')}
        />
        {toast && <ToastBanner message={toast} />}
      </div>
    );
  }

  if (screen === 'LEVEL_SELECT') {
    return (
      <div className="h-screen w-screen overflow-hidden">
        <LevelSelectScreen
          save={save}
          initialMode={levelSelectInitialMode}
          onSelectLevel={(lvl, mode) => launchGame(mode, lvl)}
          onBack={() => setScreen('HOME')}
        />
      </div>
    );
  }

  if (screen === 'SHOP') {
    return (
      <div className="h-screen w-screen overflow-hidden">
        <ShopScreen
          save={save}
          onBuyOrEquipSkin={(skinId, price) => {
            const res = buyOrEquipSkin(save, skinId, price);
            if (res.ok) setSave(res.updated);
          }}
          onBuyOrEquipAbility={(abId: AbilityId, price) => {
            const res = buyOrEquipAbility(save, abId, price);
            if (res.ok) setSave(res.updated);
          }}
          onUpgradePowerUp={(type: PowerUpType, cost) => {
            const res = upgradePowerUp(save, type, cost);
            if (res.ok) setSave(res.updated);
          }}
          onBack={() => setScreen('HOME')}
        />
      </div>
    );
  }

  if (screen === 'DAILY_REWARDS') {
    return (
      <div className="h-screen w-screen overflow-hidden">
        <DailyRewardsScreen
          save={save}
          onClaim={() => {
            const res = claimDailyReward(save);
            setSave(res.updated);
            if (res.rewardCoins > 0) {
              showToast(`Day ${res.day} Reward Claimed: +${res.rewardCoins} Coins`);
            }
          }}
          onBack={() => setScreen('HOME')}
        />
        {toast && <ToastBanner message={toast} />}
      </div>
    );
  }

  if (screen === 'ACHIEVEMENTS') {
    return (
      <div className="h-screen w-screen overflow-hidden">
        <AchievementsScreen
          save={save}
          onClaimAchievement={(id) => {
            const res = claimAchievement(save, id);
            setSave(res.updated);
            if (res.coinsAdded > 0) showToast(`Achievement Reward: +${res.coinsAdded} Coins`);
          }}
          onBack={() => setScreen('HOME')}
        />
        {toast && <ToastBanner message={toast} />}
      </div>
    );
  }

  if (screen === 'LEADERBOARD') {
    return (
      <div className="h-screen w-screen overflow-hidden">
        <LeaderboardScreen save={save} onBack={() => setScreen('HOME')} />
      </div>
    );
  }

  if (screen === 'SETTINGS') {
    return (
      <div className="h-screen w-screen overflow-hidden">
        <SettingsScreen
          save={save}
          onUpdateSettings={(partial: Partial<GameSettings>) => {
            setSave((prev) => {
              const updated = { ...prev, settings: { ...prev.settings, ...partial } };
              persistSaveData(updated);
              return updated;
            });
          }}
          onResetSave={() => {
            const fresh = resetSaveData();
            setSave(fresh);
            showToast('Save data reset');
          }}
          onBack={() => setScreen('HOME')}
        />
        {toast && <ToastBanner message={toast} />}
      </div>
    );
  }

  /* ------------------- HOME HUB ------------------- */
  return (
    <div className="h-screen w-screen bg-[#07090F] text-slate-100 flex flex-col overflow-y-auto">
      {/* Subtle neon top ambient glow */}
      <div
        className="pointer-events-none fixed inset-x-0 top-0 h-80 opacity-40"
        style={{
          background:
            'radial-gradient(ellipse 75% 60% at 50% 0%, rgba(0, 229, 255, 0.22), rgba(168, 85, 247, 0.12), transparent)',
        }}
      />

      {/* Top Navigation Bar (3-zone contract) */}
      <header className="relative z-10 shrink-0 flex items-center justify-between gap-6 px-5 sm:px-10 py-4 border-b border-slate-800/80 bg-[#07090F]/85 backdrop-blur-md">
        <div className="font-display text-2xl sm:text-3xl font-extrabold tracking-wider text-white whitespace-nowrap shrink-0">
          STICKMAN <span className="text-cyan-400">LEGEND</span>
        </div>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-300">
          <button
            onClick={() => {
              soundEngine.playClick();
              setLevelSelectInitialMode('story');
              setScreen('LEVEL_SELECT');
            }}
            className="hover:text-cyan-300 transition-colors cursor-pointer whitespace-nowrap"
          >
            Levels
          </button>
          <button
            onClick={() => {
              soundEngine.playClick();
              setScreen('SHOP');
            }}
            className="hover:text-cyan-300 transition-colors cursor-pointer whitespace-nowrap"
          >
            Shop
          </button>
          <button
            onClick={() => {
              soundEngine.playClick();
              setScreen('DAILY_REWARDS');
            }}
            className="hover:text-cyan-300 transition-colors cursor-pointer whitespace-nowrap"
          >
            Daily Rewards{dailyAvailable ? ' (1)' : ''}
          </button>
          <button
            onClick={() => {
              soundEngine.playClick();
              setScreen('ACHIEVEMENTS');
            }}
            className="hover:text-cyan-300 transition-colors cursor-pointer whitespace-nowrap"
          >
            Achievements{claimableAchievements > 0 ? ` (${claimableAchievements})` : ''}
          </button>
          <button
            onClick={() => {
              soundEngine.playClick();
              setScreen('LEADERBOARD');
            }}
            className="hover:text-cyan-300 transition-colors cursor-pointer whitespace-nowrap"
          >
            Leaderboard
          </button>
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-800 font-mono-num text-sm font-bold text-amber-300 whitespace-nowrap">
            <Coins className="w-4 h-4 text-amber-400" />
            <span>{save.coins.toLocaleString()}</span>
          </div>
          <button
            onClick={() => {
              soundEngine.playClick();
              setScreen('SETTINGS');
            }}
            aria-label="Settings"
            className="p-2 rounded-lg bg-slate-900 border border-slate-800 hover:border-cyan-400/60 text-slate-300 cursor-pointer transition-colors"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 flex-1 max-w-6xl w-full mx-auto px-5 sm:px-10 py-6 sm:py-8 flex flex-col justify-between gap-7">
        {/* Hero Split */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Left Hero Action */}
          <div className="lg:col-span-7 rounded-2xl bg-[#0D1220] border border-slate-800/90 p-6 sm:p-8 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 text-xs text-cyan-400 font-semibold tracking-wider uppercase mb-2">
                <span>Shadow Parkour</span>
                <span aria-hidden="true">·</span>
                <span>100 Levels</span>
                <span aria-hidden="true">·</span>
                <span>6 Worlds</span>
              </div>
              <h1 className="font-display text-4xl sm:text-6xl font-extrabold tracking-tight text-white leading-[0.95] text-balance">
                SHADOW PARKOUR
              </h1>
              <p className="text-sm sm:text-base text-slate-300 mt-3 max-w-xl leading-relaxed">
                Sprint across dark neon skylines, wall-kick up shadow shafts, slide under laser
                barriers, and defeat 10 mythic bosses.
              </p>

              {/* Progress summary line */}
              <div className="mt-5 flex flex-wrap items-center gap-4 text-xs text-slate-400 font-mono-num">
                <span className="flex items-center gap-1.5 text-amber-300">
                  <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                  {save.stats.totalStars} / 300 Stars
                </span>
                <span aria-hidden="true">·</span>
                <span>Unlocked Stage {continueLevel} / 100</span>
                <span aria-hidden="true">·</span>
                <span>{continueBiome.name}</span>
              </div>
            </div>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <button
                onClick={() => launchGame('story', continueLevel)}
                className="flex items-center gap-2.5 px-6 py-3.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-base transition-colors cursor-pointer shadow-[0_0_24px_rgba(0,229,255,0.3)] whitespace-nowrap"
              >
                <Play className="w-5 h-5 fill-slate-950" />
                <span>
                  {save.stats.levelsCompleted > 0
                    ? `Continue · Level ${continueLevel}`
                    : 'Play Game'}
                </span>
              </button>

              <button
                onClick={() => {
                  soundEngine.playClick();
                  setLevelSelectInitialMode('story');
                  setScreen('LEVEL_SELECT');
                }}
                className="flex items-center gap-2 px-5 py-3.5 rounded-xl bg-slate-900 border border-slate-700 hover:border-cyan-400/60 text-white font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap"
              >
                <Layers className="w-4 h-4 text-cyan-400" />
                <span>Level Selection</span>
              </button>

              <button
                onClick={() => {
                  soundEngine.playClick();
                  setScreen('SHOP');
                }}
                className="flex items-center gap-2 px-5 py-3.5 rounded-xl bg-slate-900 border border-slate-700 hover:border-purple-400/60 text-white font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap"
              >
                <ShoppingBag className="w-4 h-4 text-purple-400" />
                <span>Character Shop</span>
              </button>
            </div>
          </div>

          {/* Right Live Stickman Showcase */}
          <div className="lg:col-span-5 rounded-2xl bg-[#0D1220] border border-slate-800/90 p-6 flex flex-col justify-between items-center text-center">
            <div className="w-full flex items-center justify-between text-xs text-slate-400">
              <span>Equipped Runner</span>
              <span className="font-semibold text-cyan-300">{equippedSkin.name}</span>
            </div>

            <div
              onClick={handleStickmanEasterEgg}
              title="Tap your runner"
              className="my-2 w-full rounded-xl bg-[#070A12] border border-slate-800/70 flex items-center justify-center py-3 cursor-pointer"
            >
              <StickmanPreview skin={equippedSkin} pose="run" width={240} height={165} scale={1.8} />
            </div>

            <div className="w-full flex items-center justify-between text-xs pt-2 border-t border-slate-800/80">
              <span className="text-slate-400">Special Ability</span>
              <span className="font-semibold" style={{ color: equippedAbility.accentColor }}>
                {equippedAbility.name}
              </span>
            </div>
          </div>
        </section>

        {/* 5 Game Modes Strip */}
        <section>
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display text-xl font-bold tracking-wide text-white">Game Modes</h2>
            <span className="text-xs text-slate-400">All modes save coins & records automatically</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {/* Story Mode */}
            <button
              onClick={() => {
                soundEngine.playClick();
                setLevelSelectInitialMode('story');
                setScreen('LEVEL_SELECT');
              }}
              className="p-4 rounded-xl bg-[#0F1422] border border-slate-800 hover:border-cyan-400/70 text-left transition-colors cursor-pointer flex flex-col justify-between gap-3"
            >
              <div>
                <div className="flex items-center justify-between text-cyan-400 mb-1.5">
                  <Layers className="w-5 h-5" />
                  <span className="font-mono-num text-[11px] text-slate-400">100 Stages</span>
                </div>
                <div className="font-display text-lg font-bold text-white">Story Mode</div>
                <p className="text-xs text-slate-400 mt-0.5">
                  6 worlds, checkpoints, secret paths & bosses.
                </p>
              </div>
              <span className="text-xs font-semibold text-cyan-300">Open Stages →</span>
            </button>

            {/* Endless Run */}
            <button
              onClick={() => launchGame('endless', 1)}
              className="p-4 rounded-xl bg-[#0F1422] border border-slate-800 hover:border-purple-400/70 text-left transition-colors cursor-pointer flex flex-col justify-between gap-3"
            >
              <div>
                <div className="flex items-center justify-between text-purple-400 mb-1.5">
                  <InfinityIcon className="w-5 h-5" />
                  <span className="font-mono-num text-[11px] text-slate-400">
                    Best {save.stats.endlessBestMeters}m
                  </span>
                </div>
                <div className="font-display text-lg font-bold text-white">Endless Run</div>
                <p className="text-xs text-slate-400 mt-0.5">
                  Infinite streaming parkour with escalating speed.
                </p>
              </div>
              <span className="text-xs font-semibold text-purple-300">Start Run →</span>
            </button>

            {/* Time Challenge */}
            <button
              onClick={() => {
                soundEngine.playClick();
                setLevelSelectInitialMode('time_challenge');
                setScreen('LEVEL_SELECT');
              }}
              className="p-4 rounded-xl bg-[#0F1422] border border-slate-800 hover:border-sky-400/70 text-left transition-colors cursor-pointer flex flex-col justify-between gap-3"
            >
              <div>
                <div className="flex items-center justify-between text-sky-400 mb-1.5">
                  <Timer className="w-5 h-5" />
                  <span className="font-mono-num text-[11px] text-slate-400">
                    {save.stats.timeChallengesWon} Won
                  </span>
                </div>
                <div className="font-display text-lg font-bold text-white">Time Challenge</div>
                <p className="text-xs text-slate-400 mt-0.5">
                  Beat the countdown timer for high coin bounties.
                </p>
              </div>
              <span className="text-xs font-semibold text-sky-300">Select Course →</span>
            </button>

            {/* Survival Mode */}
            <button
              onClick={() => launchGame('survival', 1)}
              className="p-4 rounded-xl bg-[#0F1422] border border-slate-800 hover:border-amber-400/70 text-left transition-colors cursor-pointer flex flex-col justify-between gap-3"
            >
              <div>
                <div className="flex items-center justify-between text-amber-400 mb-1.5">
                  <Flame className="w-5 h-5" />
                  <span className="font-mono-num text-[11px] text-slate-400">
                    Best Wave {save.stats.survivalBestWave}
                  </span>
                </div>
                <div className="font-display text-lg font-bold text-white">Survival Mode</div>
                <p className="text-xs text-slate-400 mt-0.5">
                  Single-life arena gauntlet against enemy waves.
                </p>
              </div>
              <span className="text-xs font-semibold text-amber-300">Enter Arena →</span>
            </button>

            {/* Boss Challenge */}
            <button
              onClick={() => {
                soundEngine.playClick();
                setLevelSelectInitialMode('boss_challenge');
                setScreen('LEVEL_SELECT');
              }}
              className="p-4 rounded-xl bg-[#0F1422] border border-slate-800 hover:border-rose-400/70 text-left transition-colors cursor-pointer flex flex-col justify-between gap-3"
            >
              <div>
                <div className="flex items-center justify-between text-rose-400 mb-1.5">
                  <Crown className="w-5 h-5" />
                  <span className="font-mono-num text-[11px] text-slate-400">
                    {save.stats.bossesDefeated} Slain
                  </span>
                </div>
                <div className="font-display text-lg font-bold text-white">Boss Challenge</div>
                <p className="text-xs text-slate-400 mt-0.5">
                  Rematch world guardians every 10th level.
                </p>
              </div>
              <span className="text-xs font-semibold text-rose-300">Fight Boss →</span>
            </button>
          </div>
        </section>

        {/* Bottom Quick Feature Tiles (Mobile-accessible navigation) */}
        <section className="grid grid-cols-2 sm:grid-cols-4 gap-3 pb-2">
          <button
            onClick={() => {
              soundEngine.playClick();
              setScreen('DAILY_REWARDS');
            }}
            className="p-3.5 rounded-xl bg-[#0F1422] border border-slate-800 hover:border-amber-400/60 flex items-center gap-3 text-left cursor-pointer transition-colors"
          >
            <Gift className={`w-5 h-5 shrink-0 ${dailyAvailable ? 'text-amber-400' : 'text-slate-400'}`} />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-white truncate">Daily Rewards</div>
              <div className="text-xs text-slate-400 truncate">
                {dailyAvailable ? 'Claim today!' : `Streak ${save.dailyReward.streak}d`}
              </div>
            </div>
          </button>

          <button
            onClick={() => {
              soundEngine.playClick();
              setScreen('ACHIEVEMENTS');
            }}
            className="p-3.5 rounded-xl bg-[#0F1422] border border-slate-800 hover:border-cyan-400/60 flex items-center gap-3 text-left cursor-pointer transition-colors"
          >
            <Award className="w-5 h-5 shrink-0 text-cyan-400" />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-white truncate">Achievements</div>
              <div className="text-xs text-slate-400 truncate">
                {claimableAchievements > 0
                  ? `${claimableAchievements} ready to claim`
                  : `${save.achievementsClaimed.length}/${ACHIEVEMENTS.length} done`}
              </div>
            </div>
          </button>

          <button
            onClick={() => {
              soundEngine.playClick();
              setScreen('LEADERBOARD');
            }}
            className="p-3.5 rounded-xl bg-[#0F1422] border border-slate-800 hover:border-purple-400/60 flex items-center gap-3 text-left cursor-pointer transition-colors"
          >
            <Trophy className="w-5 h-5 shrink-0 text-purple-400" />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-white truncate">Leaderboard</div>
              <div className="text-xs text-slate-400 truncate">Records & rivals</div>
            </div>
          </button>

          <button
            onClick={() => {
              soundEngine.playClick();
              setScreen('SETTINGS');
            }}
            className="p-3.5 rounded-xl bg-[#0F1422] border border-slate-800 hover:border-slate-600 flex items-center gap-3 text-left cursor-pointer transition-colors"
          >
            <Settings className="w-5 h-5 shrink-0 text-slate-300" />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-white truncate">Settings</div>
              <div className="text-xs text-slate-400 truncate">Audio & controls</div>
            </div>
          </button>
        </section>
      </main>

      {toast && <ToastBanner message={toast} />}
    </div>
  );
}

function ToastBanner({ message }: { message: string }) {
  return (
    <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl bg-[#111829] border border-cyan-400/70 text-sm font-semibold text-cyan-200 shadow-lg whitespace-nowrap">
      {message}
    </div>
  );
}
