import { useEffect } from 'react';
import { healthApi } from '@/lib/api/endpoints';
import { PublicFooter } from '@/components/public/PublicFooter';
import { PublicHeader } from '@/components/public/PublicHeader';
import { DayByDay } from './landing/DayByDay';
import { Hero } from './landing/Hero';
import { Inside } from './landing/Inside';
import { JustAsk } from './landing/JustAsk';

export default function LandingPage() {
  // Wake the backend while the visitor reads, so the first sign-in is not a cold start.
  useEffect(() => {
    healthApi.check().catch(() => {
      // Warm-up only.
    });
  }, []);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <PublicHeader overPicture />
      <main id="main-content">
        <Hero />
        <DayByDay />
        <Inside />
        <JustAsk />
      </main>
      <PublicFooter />
    </div>
  );
}
