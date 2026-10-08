"use client";

import Link from 'next/link';
import Image from 'next/image';
import { motion, useMotionValue, useTransform, animate } from 'motion/react';
import { useState, useEffect } from 'react';
import { ArrowRight } from 'lucide-react';
import TopNavBar from '@/components/layout/top-nav-bar';
import Footer from '@/components/layout/footer';
import ParticleFlow from '@/components/effects/particle-flow';
import GodRays from '@/components/effects/god-rays';
import Waveform from '@/components/effects/waveform';

export default function Home() {
  const [isMounted, setIsMounted] = useState(false);
  const [isSettled, setIsSettled] = useState(false);
  
  const sweepProgress = useMotionValue(0);
  const textClipPath = useTransform(sweepProgress, [0, 1], ['inset(-20% 100% -20% -20%)', 'inset(-20% 0% -20% -20%)']);
  const playheadLeft = useTransform(sweepProgress, [0, 1], ['0%', '100%']);

  useEffect(() => {
    setIsMounted(true);
    const hasRun = sessionStorage.getItem('heroEntranceRun');
    if (!hasRun) {
      const runAnimation = async () => {
        await new Promise(r => setTimeout(r, 400));
        await animate(sweepProgress, 1, {
          duration: 1.4,
          ease: [0.16, 1, 0.3, 1]
        });
        setIsSettled(true);
        sessionStorage.setItem('heroEntranceRun', 'true');
      };
      runAnimation();
    } else {
      sweepProgress.set(1);
      setIsSettled(true);
    }
  }, [sweepProgress]);

  const staggerContainer = {
    hidden: { opacity: 0 },
    show: {
      opacity: 1,
      transition: {
        staggerChildren: 0.1,
      }
    }
  };

  const fadeUp = {
    hidden: { opacity: 0, y: 24 },
    show: { opacity: 1, y: 0, transition: { duration: 0.6, ease: [0.16, 1, 0.3, 1] as const } }
  };


  const fadeUpDelayed = {
    hidden: { opacity: 0, y: 24 },
    show: { opacity: 1, y: 0, transition: { duration: 0.6, ease: [0.16, 1, 0.3, 1] as const, delay: 0.8 } }
  };

  return (
    <div className="min-h-[100dvh] flex flex-col bg-[#050505] text-[#FAFAFA] font-sans selection:bg-[#EAB308] selection:text-white">
      <TopNavBar />

      <main className="flex-grow flex flex-col pt-24 md:pt-32 relative">
        
        {/* HERO SECTION - Editorial Split */}
        <section className="relative px-6 md:px-12 lg:px-24 max-w-[1400px] mx-auto w-full mb-32 md:mb-48">
          <div className="flex flex-col md:flex-row items-center gap-16 md:gap-8">
            
            {/* Left: Typography Anchor */}
            <motion.div 
              className="w-full md:w-7/12 z-10 flex flex-col items-start relative"
              variants={staggerContainer}
              initial="hidden"
              animate="show"
            >
              {/* Structural framing motif & Eyebrow */}
              <motion.div variants={fadeUp} className="flex items-center gap-4 mb-8">
                 <div className="w-1.5 h-1.5 rounded-full bg-[#EAB308]" />
                 <div className="h-[1px] w-8 bg-white/20" />
                 <span className="text-[#EAB308] font-mono font-bold text-[13px] tracking-[0.2em] uppercase">Elite Talent</span>
                 <div className="h-[1px] w-16 bg-white/20" />
              </motion.div>

              <div className="relative w-fit">
                {/* The text with a dynamic clipPath */}
                <motion.h1 
                  style={{ clipPath: textClipPath }}
                  className="font-display text-5xl md:text-7xl lg:text-[6rem] font-extrabold leading-[1.05] tracking-tight text-[#FAFAFA] mb-8 relative z-10"
                >
                  Conquer your <br className="hidden md:block"/> nerves.
                </motion.h1>

                {/* The "Sweeping" Laser overlay */}
                {isMounted && !isSettled && (
                  <motion.div 
                    className="absolute top-0 bottom-0 z-20 pointer-events-none flex items-center justify-center mix-blend-screen"
                    style={{ left: playheadLeft, x: '-50%' }}
                  >
                    <motion.div 
                      layoutId="waveform-hero" 
                      className="w-24 md:w-32 h-[120%] flex items-center justify-center opacity-100"
                    >
                      <Waveform />
                      {/* Bright inner core for the laser sweep */}
                      <div className="absolute inset-0 bg-[#EAB308] opacity-60 blur-2xl rounded-full" />
                      <div className="absolute inset-y-0 w-1 bg-white blur-[2px] opacity-80" />
                    </motion.div>
                  </motion.div>
                )}
              </div>
              
              {/* Settled state container */}
              <div className="flex items-center gap-6 mb-12 min-h-[32px]">
                {/* The resting waveform drops in here via layoutId */}
                {(isSettled || !isMounted) && (
                  <motion.div 
                    layoutId="waveform-hero"
                    className="h-8 w-32 opacity-70 mix-blend-screen pointer-events-none"
                    transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
                  >
                    <Waveform />
                  </motion.div>
                )}
                {/* Connecting hairline */}
                <motion.div variants={fadeUpDelayed} className="flex items-center gap-6">
                  <div className="h-[1px] w-24 bg-white/10 hidden md:block" />
                  <div className="w-1.5 h-1.5 rounded-full bg-white/20 hidden md:block" />
                </motion.div>
              </div>
              
              <motion.div variants={fadeUpDelayed} className="flex items-center gap-6">
                {/* Button-in-Button CTA Pattern */}
                <Link href="/setup" className="group flex items-center bg-[#EAB308] text-white rounded-full pl-6 pr-2 py-2 hover:bg-[#ca8a04] transition-colors active:scale-[0.98]">
                  <span className="font-semibold tracking-wide text-sm mr-4">BEGIN SESSION</span>
                  <div className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center transition-transform group-hover:translate-x-1 group-hover:-translate-y-[1px] group-hover:scale-105">
                    <ArrowRight className="w-4 h-4" />
                  </div>
                </Link>
              </motion.div>
            </motion.div>

            {/* Right: Duotone Editorial Image */}
            <motion.div 
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] as const, delay: 0.2 }}
              className="w-full md:w-5/12 relative"
            >
              <div className="relative aspect-[3/4] w-full max-w-md ml-auto">
                {/* Constellation Motif overlay */}
                <div className="absolute -left-12 top-1/4 w-24 h-[1px] bg-white/20 z-20 hidden md:block" />
                <div className="absolute -left-12 top-1/4 w-1.5 h-1.5 rounded-full bg-[#FAFAFA] z-20 hidden md:block -translate-y-1/2" />
                
                <div className="absolute -right-8 bottom-1/3 w-16 h-[1px] bg-white/20 z-20 hidden md:block" />
                <div className="absolute -right-8 bottom-1/3 w-1.5 h-1.5 rounded-full bg-[#FAFAFA] z-20 hidden md:block -translate-y-1/2" />
                
                {/* Image Container with Double-Bezel */}
                <div className="w-full h-full rounded-[2rem] p-1.5 border border-white/10 bg-white/5 relative z-10">
                  <div className="w-full h-full rounded-[calc(2rem-0.375rem)] overflow-hidden relative shadow-[inset_0_1px_1px_rgba(255,255,255,0.15)]">
                    <ParticleFlow />
                  </div>
                </div>
              </div>
            </motion.div>

          </div>
        </section>

        {/* NAKED METRICS SECTION */}
        <section className="border-y border-white/10 relative">
          <div className="max-w-[1400px] mx-auto grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-white/10">
            <div className="p-12 md:p-16 flex flex-col justify-center">
              <div className="font-display text-5xl md:text-6xl font-bold mb-4">85+</div>
              <div className="text-xs font-mono text-[#9CA3AF] tracking-[0.1em] uppercase">Candidates Evaluated</div>
            </div>
            <div className="p-12 md:p-16 flex flex-col justify-center">
              <div className="font-display text-5xl md:text-6xl font-bold mb-4">18<span className="text-3xl text-[#9CA3AF]">d</span></div>
              <div className="text-xs font-mono text-[#9CA3AF] tracking-[0.1em] uppercase">Average Time to Hire</div>
            </div>
            <div className="p-12 md:p-16 flex flex-col justify-center">
              <div className="font-display text-5xl md:text-6xl font-bold mb-4 text-[#EAB308]">96%</div>
              <div className="text-xs font-mono text-[#9CA3AF] tracking-[0.1em] uppercase">Offer Acceptance</div>
            </div>
          </div>
        </section>

        {/* ASYMMETRICAL FEATURE BENTO with God Rays Background */}
        <div className="relative w-full border-b border-white/10">
          <div className="absolute inset-0 z-0">
            <GodRays 
              colors={{ base: '#050505', accent: '#CC5500', highlight: '#FAFAFA' }} 
            />
            {/* Smooth vertical fade so the rays blend naturally with adjacent sections */}
            <div className="absolute inset-0 bg-gradient-to-b from-[#050505] via-transparent to-[#050505]" />
          </div>

          <section className="py-32 px-6 md:px-12 lg:px-24 max-w-[1400px] mx-auto w-full relative z-10">
            <div className="mb-20 max-w-2xl">
            <h2 className="font-display text-4xl md:text-5xl font-bold leading-tight mb-6">Hiring Success Built <br/> on Precision</h2>
            <p className="text-[#9CA3AF] text-lg leading-relaxed">
              We replace subjective human bias with rigorous, high-fidelity technical evaluation.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
            
            {/* Massive left block */}
            <motion.div 
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.6 }}
              className="md:col-span-8 rounded-[2rem] border border-white/10 bg-[#111111] p-2 relative overflow-hidden"
            >
              <div className="rounded-[calc(2rem-0.5rem)] bg-[#1A1A1A] h-full p-8 md:p-12 min-h-[400px] flex flex-col justify-end relative shadow-[inset_0_1px_1px_rgba(255,255,255,0.05)] border border-white/5">
                {/* Duotone Visual inside card */}
                <div className="absolute inset-0 z-0">
                  <Image 
                    src="/feature_bg.jpg" 
                    alt="Data visualization" 
                    fill 
                    className="object-cover duotone-amber-blue opacity-50 mix-blend-screen" 
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#1A1A1A] via-[#1A1A1A]/80 to-transparent" />
                </div>
                
                <h3 className="font-display text-2xl font-bold mb-4 z-10">Real-Time Voice AI</h3>
                <p className="text-[#9CA3AF] max-w-md z-10">
                  Engage in zero-latency spoken dialogue. The model adapts to your pacing, tone, and technical depth instantly.
                </p>
              </div>
            </motion.div>

            {/* Right stacked blocks */}
            <div className="md:col-span-4 flex flex-col gap-6">
              
              <motion.div 
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{ duration: 0.6, delay: 0.1 }}
                className="flex-1 rounded-[2rem] border border-white/10 bg-[#111111] p-2"
              >
                <div className="rounded-[calc(2rem-0.5rem)] bg-[#1A1A1A] h-full p-8 flex flex-col justify-end shadow-[inset_0_1px_1px_rgba(255,255,255,0.05)] border border-white/5">
                  <h3 className="font-display text-xl font-bold mb-3">Dynamic Strategy</h3>
                  <p className="text-[#9CA3AF] text-sm leading-relaxed">
                    Questions evolve based on your previous answers. No static scripts, no predictable flows.
                  </p>
                </div>
              </motion.div>

              <motion.div 
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{ duration: 0.6, delay: 0.2 }}
                className="flex-1 rounded-[2rem] border border-white/10 bg-[#111111] p-2"
              >
                <div className="rounded-[calc(2rem-0.5rem)] bg-[#1A1A1A] h-full p-8 flex flex-col justify-end shadow-[inset_0_1px_1px_rgba(255,255,255,0.05)] border border-white/5">
                  <h3 className="font-display text-xl font-bold mb-3">Instant Feedback</h3>
                  <p className="text-[#9CA3AF] text-sm leading-relaxed">
                    Detailed breakdowns immediately post-session. Track improvement and master your narrative.
                  </p>
                </div>
              </motion.div>

            </div>
          </div>
          </section>
        </div>

        {/* THE FLOW (CONSTELLATION PATH) */}
        <section className="py-32 px-6 md:px-12 lg:px-24 max-w-[1400px] mx-auto w-full relative">
          <div className="mb-24 text-center max-w-2xl mx-auto">
            <h2 className="font-display text-4xl md:text-5xl font-bold leading-tight mb-6">The Methodology</h2>
            <p className="text-[#9CA3AF] text-lg leading-relaxed">
              A systematic approach to perfecting your interview technique.
            </p>
          </div>

          <div className="relative max-w-4xl mx-auto">
            {/* The SVG Hairline Path */}
            <div className="absolute top-8 bottom-8 left-[19px] md:left-1/2 md:-translate-x-1/2 w-[1px] bg-white/10 z-0" />
            
            <div className="space-y-24 relative z-10">
              
              {/* Step 1 */}
              <motion.div 
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.5 }}
                className="flex flex-col md:flex-row items-start md:items-center gap-8 md:gap-16"
              >
                <div className="hidden md:block md:w-1/2 text-right">
                  <h3 className="font-display text-2xl font-bold mb-3">1. Select Target</h3>
                  <p className="text-[#9CA3AF] text-sm leading-relaxed max-w-sm ml-auto">Define the role, seniority, and company archetype. The AI calibrates its expectations immediately.</p>
                </div>
                <div className="relative shrink-0 flex items-center justify-center w-10 h-10 rounded-full border border-white/20 bg-[#050505] shadow-[0_0_15px_rgba(234, 179, 8,0.15)]">
                  <div className="w-2 h-2 rounded-full bg-[#EAB308]" />
                </div>
                <div className="md:hidden w-full">
                  <h3 className="font-display text-2xl font-bold mb-3">1. Select Target</h3>
                  <p className="text-[#9CA3AF] text-sm leading-relaxed">Define the role, seniority, and company archetype. The AI calibrates its expectations immediately.</p>
                </div>
                <div className="hidden md:block md:w-1/2" />
              </motion.div>

              {/* Step 2 */}
              <motion.div 
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.5 }}
                className="flex flex-col md:flex-row items-start md:items-center gap-8 md:gap-16"
              >
                <div className="hidden md:block md:w-1/2" />
                <div className="relative shrink-0 flex items-center justify-center w-10 h-10 rounded-full border border-white/20 bg-[#050505] shadow-[0_0_15px_rgba(234, 179, 8,0.15)]">
                  <div className="w-2 h-2 rounded-full bg-[#EAB308]" />
                </div>
                <div className="w-full md:w-1/2">
                  <h3 className="font-display text-2xl font-bold mb-3">2. Voice Session</h3>
                  <p className="text-[#9CA3AF] text-sm leading-relaxed max-w-sm">Engage in a live, high-fidelity technical conversation. No latency, no scripts, pure signal.</p>
                </div>
              </motion.div>

              {/* Step 3 */}
              <motion.div 
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.5 }}
                className="flex flex-col md:flex-row items-start md:items-center gap-8 md:gap-16"
              >
                <div className="hidden md:block md:w-1/2 text-right">
                  <h3 className="font-display text-2xl font-bold mb-3">3. Diagnostics</h3>
                  <p className="text-[#9CA3AF] text-sm leading-relaxed max-w-sm ml-auto">Review your performance telemetry. Identify knowledge gaps, pacing issues, and narrative weakness instantly.</p>
                </div>
                <div className="relative shrink-0 flex items-center justify-center w-10 h-10 rounded-full border border-white/20 bg-[#050505] shadow-[0_0_15px_rgba(234, 179, 8,0.15)]">
                  <div className="w-2 h-2 rounded-full bg-[#EAB308]" />
                </div>
                <div className="md:hidden w-full">
                  <h3 className="font-display text-2xl font-bold mb-3">3. Diagnostics</h3>
                  <p className="text-[#9CA3AF] text-sm leading-relaxed">Review your performance telemetry. Identify knowledge gaps, pacing issues, and narrative weakness instantly.</p>
                </div>
                <div className="hidden md:block md:w-1/2" />
              </motion.div>

            </div>
          </div>
        </section>

      </main>

      <Footer />
    </div>
  );
}
