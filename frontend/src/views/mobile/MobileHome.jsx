'use client';
/**
 * MobileHome -- Mobile landing page.
 * Lightweight WebP media, clinical Dentzy typography, and touch-native forms.
 * Zero emojis. All SVG icons.
 */
import Link from 'next/link';
import React, { useState, useRef, useEffect } from 'react';
import { AnimatePresence } from 'framer-motion';
import { ShieldCheck, Clock, Layers, Headphones, Send, Loader2, MapPin, Phone, Mail } from 'lucide-react';
import { ThankYouAnimation } from '../../components/ui/thank-you-animation';
import { getContactUrl } from '../../api/client';
import MobileHeader from '../../components/mobile/MobileHeader';
import Footer from '../../components/Footer';
import './MobileHome.css';
import { Ico } from '../../components/common/DashboardIcons';
import {
  HERO_MEDIA,
  SERVICES_DATA,
  PRODUCTS_DATA,
  PROCESS_STEPS,
  PROCESS_COPY,
  WHY_CHOOSE_DATA,
  ABOUT_DATA,
  PERFECT_SMILE_DATA,
  FUTURE_SERVICES,
  CONTACT_INFO,
} from '../../data/landingContent';

/* ============================================================
   ICON MAPPING FOR SHARED DATA
============================================================ */
const WHY_ICONS = {
  quality: ShieldCheck,
  turnaround: Clock,
  digital: Layers,
  support: Headphones,
};

/* ============================================================
   COMPONENT
============================================================ */
const MobileHome = () => {
  const [formData, setFormData] = useState({
    user_name: '',
    user_email: '',
    contact_number: '',
    subject: '',
    message: '',
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [statusMessage, setStatusMessage] = useState({ type: '', text: '' });
  const [hpWebsite, setHpWebsite] = useState('');
  const aboutSectionRef = useRef(null);
  const aboutVideoRef = useRef(null);
  const productsSectionRef = useRef(null);
  const productsVideoRef = useRef(null);
  const [loadAboutVideo, setLoadAboutVideo] = useState(false);
  const [loadProductsVideo, setLoadProductsVideo] = useState(false);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') {
      setLoadAboutVideo(true);
      setLoadProductsVideo(true);
      return undefined;
    }

    const targets = [
      { el: aboutSectionRef.current, onVisible: () => setLoadAboutVideo(true) },
      { el: productsSectionRef.current, onVisible: () => setLoadProductsVideo(true) },
    ].filter((t) => t.el);

    if (targets.length === 0) return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const match = targets.find((t) => t.el === entry.target);
          if (match) {
            match.onVisible();
            observer.unobserve(entry.target);
          }
        }
      },
      { rootMargin: '250px' },
    );

    for (const t of targets) observer.observe(t.el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (loadAboutVideo && aboutVideoRef.current) {
      aboutVideoRef.current.load();
      aboutVideoRef.current.play().catch(() => {});
    }
  }, [loadAboutVideo]);

  useEffect(() => {
    if (loadProductsVideo && productsVideoRef.current) {
      productsVideoRef.current.load();
      productsVideoRef.current.play().catch(() => {});
    }
  }, [loadProductsVideo]);

  const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  const handleChange = (e) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSubmitting) return;
    const trimmedName = formData.user_name.trim();
    const trimmedEmail = formData.user_email.trim();
    const trimmedMessage = formData.message.trim();
    if (!trimmedName || !trimmedEmail || !trimmedMessage) {
      setStatusMessage({ type: 'error', text: 'Please fill in all required fields (Name, Email, Message).' });
      return;
    }
    if (!EMAIL_REGEX.test(trimmedEmail)) {
      setStatusMessage({ type: 'error', text: 'Please enter a valid email address (e.g. doctor@clinic.com).' });
      return;
    }
    setIsSubmitting(true);
    setStatusMessage({ type: '', text: '' });
    try {
      const response = await fetch(getContactUrl(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmedName,
          email: trimmedEmail,
          phone: formData.contact_number.trim(),
          subject: formData.subject.trim(),
          message: trimmedMessage,
          hp_website: hpWebsite,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok) {
        setIsSubmitted(true);
        setStatusMessage({ type: '', text: '' });
        setFormData({ user_name: '', user_email: '', contact_number: '', subject: '', message: '' });
      } else {
        setStatusMessage({ type: 'error', text: data.error || 'Unable to submit your message. Please try again.' });
      }
    } catch {
      setStatusMessage({ type: 'error', text: 'Failed to connect to the server. Please try again later.' });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReset = () => {
    setIsSubmitted(false);
    setStatusMessage({ type: '', text: '' });
  };

  return (
    <div className="m-landing-shell">
      <MobileHeader title={null} showLogin={true} />

      <main className="m-home-content">

        {/* 1. Hero Banner */}
        <section className="m-hero" id="home">
          <video
            className="m-hero__video"
            autoPlay
            loop
            muted
            playsInline
            preload="metadata"
            poster="/images/hero-mobile.webp"
          >
            <source src={HERO_MEDIA.videoSrc} type="video/mp4" />
          </video>
          <div className="m-hero__overlay" />
          <div className="m-hero__text">
            <h1>
              <span className="m-hero__line1 dentzy-brand--light">CRAF<span className="dentzy-t">T</span>ED WITH CARE</span>
              <span className="m-hero__line2">{HERO_MEDIA.line2}</span>
            </h1>
          </div>
        </section>

        {/* 2. Intro / Mission */}
        <section className="m-intro-section">
          <h2 className="m-section-title">
            <span className="m-intro-highlight">Your Partner In Modern Dentistry</span>
          </h2>
          <p className="m-intro-text">
            At <span className="dentzy-brand">DEN<span className="dentzy-t">T</span>ZY</span>, we don&apos;t just take orders; we provide collaborative laboratory solutions. Our dedicated technical support team
            is available for real-time case consultations, ensuring every restoration fits accurately the first time.
          </p>
        </section>

        {/* 3. Services Horizontal Scroll */}
        <section className="m-services-section" id="services">
          <h2 className="m-section-title">Our Signature Services</h2>
          <div className="m-services-scroll">
            {SERVICES_DATA.map((s) => (
              <div key={s.key} className="m-service-card">
                <div className="m-service-card__img">
                  <img src={s.image} alt={s.title} decoding="async" />
                </div>
                <div className="m-service-card__body">
                  <h3>{s.title}</h3>
                  <p>{s.description}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* 4. Process */}
        <section className="m-process-section">
          <h2 className="m-section-title">
            The <span className="dentzy-brand">DEN<span className="dentzy-t">T</span>ZY</span> Process
          </h2>
          <div className="m-process-steps">
            {PROCESS_STEPS.map((item, i) => (
              <React.Fragment key={item.key}>
                <div className="m-process-step">
                  <div className="m-process-step__num">{item.step}</div>
                  <span className="m-process-step__label">{item.label}</span>
                </div>
                {i < PROCESS_STEPS.length - 1 && (
                  <div className="m-process-arrow" aria-hidden="true">
                    {Ico.arrowRight(16, 2.5)}
                  </div>
                )}
              </React.Fragment>
            ))}
          </div>
          <div className="m-cuz-card">
            <div className="m-cuz-content">
              <h3>BE A <span className="dentzy-brand">DEN<span className="dentzy-t">T</span>ZY</span> CUZ...</h3>
              <p>{PROCESS_COPY.cuzSubtitle}</p>
            </div>
            <div className="m-cuz-image">
              <img src={PROCESS_COPY.cuzImage} alt={PROCESS_COPY.cuzAlt} loading="lazy" decoding="async" />
            </div>
          </div>
        </section>

        {/* 5. CTA Banner */}
        <section className="m-cta-banner">
          <div className="m-cta-inner">
            <h2>ARE YOU A DENTIST?</h2>
            <Link href="/login" className="m-cta-btn">Get Started</Link>
          </div>
        </section>

        {/* 6. About Dentzy */}
        <section className="m-about-section" id="about" ref={aboutSectionRef}>
          <video
            ref={aboutVideoRef}
            className="m-about-video"
            autoPlay
            loop
            muted
            playsInline
            preload="none"
            poster="/images/about-mobile.webp"
          >
            {loadAboutVideo && <source src={HERO_MEDIA.aboutVideoSrc} type="video/mp4" />}
          </video>
          <div className="m-about-overlay" />
          <div className="m-about-content">
            <h2>About <span className="dentzy-brand--light">DEN<span className="dentzy-t">T</span>ZY</span></h2>
            <p>{ABOUT_DATA.bannerSubtitle}</p>
          </div>
        </section>

        {/* 7. About Details */}
        <section className="m-details-section">
          <h2 className="m-section-title">{ABOUT_DATA.detailsTitle}</h2>
          <div className="m-details-intro">
            <p>
              At <span className="dentzy-brand">DEN<span className="dentzy-t">T</span>ZY</span>, we are dedicated to delivering the restorations that meet the needs of today&apos;s dentistry.
              We ensure consistent quality, accuracy, and aesthetics in every case we handle.
              Our focus is simple — to support dentists with reliable solutions that help create
              confident, natural-looking smiles.
            </p>
          </div>
          <div className="m-details-cards">
            <div className="m-details-card">
              <p>
                Dentzy is a leading Indian dental brand founded by Tanish Dinesh Poojari, a
                Certified Dental Technician (CDT). Built on a legacy of excellence, Dentzy is
                backed by its parent company, Namrata Dental Solutions, which has been a
                trusted leader in the dental laboratory industry mainly in Maharashtra for more than 30
                years.
              </p>
            </div>
            <div className="m-details-card">
              <p>
                After observing the frequent friction between dental laboratories and clinicians — often caused by
                poor customer service and a lack of mutual understanding — we recognized a significant gap in the
                industry. To bridge this divide, we envisioned a fully digital dental laboratory ecosystem.
              </p>
            </div>
          </div>
        </section>

        {/* 8. Perfect Smile */}
        <section className="m-smile-section">
          <div className="m-smile-content">
            <h2>{PERFECT_SMILE_DATA.headlineLines.join(' ')}</h2>
            <p className="m-smile-sub">{PERFECT_SMILE_DATA.subtitle}</p>
            <div className="m-smile-brand">
              <span className="dentzy-brand">DEN<span className="dentzy-t">T</span>ZY</span>
            </div>
            <p className="m-smile-footer">{PERFECT_SMILE_DATA.footerLines.join(' ')}</p>
          </div>
          <div className="m-smile-img">
            <img src={PERFECT_SMILE_DATA.image} alt={PERFECT_SMILE_DATA.imageAlt} loading="lazy" decoding="async" />
          </div>
        </section>

        {/* 9. Products Intro */}
        <section className="m-products-intro" id="products" ref={productsSectionRef}>
          <video
            ref={productsVideoRef}
            className="m-products-video"
            autoPlay
            loop
            muted
            playsInline
            preload="none"
            poster="/images/products-mobile.webp"
          >
            {loadProductsVideo && <source src={HERO_MEDIA.productsVideoSrc} type="video/mp4" />}
          </video>
          <div className="m-products-overlay" />
          <div className="m-products-content">
            <h2>Our <span className="dentzy-brand--light">PRODUC<span className="dentzy-t">T</span>S</span></h2>
            <p>Precision You Can Rely On</p>
          </div>
        </section>

        {/* 10. Products Catalog (DentzyMakesUs) */}
        <section className="m-catalog-section">
          <h2 className="m-section-title">This Is What Makes Us <span className="dentzy-brand">DEN<span className="dentzy-t">T</span>ZY</span></h2>
          <div className="m-catalog-list">
            {PRODUCTS_DATA.map((p) => (
              <div key={p.key} className="m-catalog-card">
                <div className="m-catalog-img">
                  <img src={p.image} alt={p.title} loading="lazy" decoding="async" />
                </div>
                <div className="m-catalog-body">
                  <h3>{p.title}</h3>
                  <p>{p.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* 11. Why Dentzy */}
        <section className="m-why-section" id="why-choose">
          <h2 className="m-section-title">Why Choose <span className="dentzy-brand">DEN<span className="dentzy-t">T</span>ZY</span>?</h2>
          <div className="m-why-list">
            {WHY_CHOOSE_DATA.map((w) => {
              const Icon = WHY_ICONS[w.key];
              return (
                <div key={w.key} className="m-why-item">
                  <span className="m-why-icon" aria-hidden="true">
                    {Icon && <Icon size={18} />}
                  </span>
                  <div className="m-why-text">
                    <h3>{w.title}</h3>
                    <p>{w.desc}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* 12. Future Services */}
        <section className="m-future-section">
          <p className="m-future-text">
            {FUTURE_SERVICES.text}
          </p>
        </section>

        {/* 13. Connect With Us */}
        <section className="m-connect-section" id="contact">
          <h2 className="m-connect-title">CONNECT</h2>
          <p className="m-connect-sub">WITH US</p>
        </section>

        {/* 14. Contact Details & Inquiry Form */}
        <section className="m-contact-form-section" id="contact-form">
          <div className="m-contact-info-card">
            <h2 className="m-section-title">Reach Our Lab Desk</h2>
            <ul className="m-contact-info-list">
              <li className="m-contact-info-row">
                <MapPin size={18} className="m-contact-info-icon" aria-hidden="true" />
                <span>{CONTACT_INFO.fullAddress}</span>
              </li>
              <li className="m-contact-info-row">
                <Phone size={18} className="m-contact-info-icon" aria-hidden="true" />
                <a href={CONTACT_INFO.phoneHref} className="m-contact-info-link">{CONTACT_INFO.phone}</a>
              </li>
              <li className="m-contact-info-row">
                <Mail size={18} className="m-contact-info-icon" aria-hidden="true" />
                <a href={CONTACT_INFO.emailHref} className="m-contact-info-link">{CONTACT_INFO.email}</a>
              </li>
              <li className="m-contact-info-row">
                <Clock size={18} className="m-contact-info-icon" aria-hidden="true" />
                <span>{CONTACT_INFO.hours}</span>
              </li>
            </ul>
          </div>

          <div className="m-contact-card">
            <AnimatePresence mode="wait">
              {!isSubmitted ? (
                <form className="m-contact-form" onSubmit={handleSubmit} noValidate key="form">
                  <div className="m-cf-field">
                    <label className="m-cf-label" htmlFor="m-cf-name">Name *</label>
                    <input
                      id="m-cf-name"
                      type="text"
                      name="user_name"
                      placeholder="Dr. Rajesh Sharma"
                      autoComplete="name"
                      className="m-cf-input"
                      value={formData.user_name}
                      onChange={handleChange}
                      maxLength={100}
                      required
                    />
                  </div>

                  <div className="m-cf-row">
                    <div className="m-cf-field">
                      <label className="m-cf-label" htmlFor="m-cf-email">Email *</label>
                      <input
                        id="m-cf-email"
                        type="email"
                        name="user_email"
                        placeholder="doctor@clinic.com"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        autoComplete="email"
                        inputMode="email"
                        className="m-cf-input"
                        value={formData.user_email}
                        onChange={handleChange}
                        maxLength={100}
                        required
                      />
                    </div>
                    <div className="m-cf-field">
                      <label className="m-cf-label" htmlFor="m-cf-phone">Phone</label>
                      <input
                        id="m-cf-phone"
                        type="tel"
                        name="contact_number"
                        placeholder="+91 98765 43210"
                        inputMode="tel"
                        autoComplete="tel"
                        className="m-cf-input"
                        value={formData.contact_number}
                        onChange={handleChange}
                        maxLength={20}
                      />
                    </div>
                  </div>

                  <div className="m-cf-field">
                    <label className="m-cf-label" htmlFor="m-cf-subject">Subject</label>
                    <input
                      id="m-cf-subject"
                      type="text"
                      name="subject"
                      placeholder="Zirconia Case Inquiry"
                      className="m-cf-input"
                      value={formData.subject}
                      onChange={handleChange}
                      maxLength={200}
                    />
                  </div>

                  <div className="m-cf-field">
                    <label className="m-cf-label" htmlFor="m-cf-message">Message *</label>
                    <textarea
                      id="m-cf-message"
                      name="message"
                      placeholder="Please describe your clinical case or inquiry..."
                      className="m-cf-input m-cf-textarea"
                      rows={4}
                      value={formData.message}
                      onChange={handleChange}
                      maxLength={15000}
                      required
                    />
                  </div>

                  {/* Honeypot */}
                  <div
                    style={{ position: 'absolute', left: '-9999px', opacity: 0, height: 0, overflow: 'hidden' }}
                    aria-hidden="true"
                  >
                    <input
                      type="text"
                      name="hp_website"
                      tabIndex={-1}
                      autoComplete="off"
                      value={hpWebsite}
                      onChange={(e) => setHpWebsite(e.target.value)}
                    />
                  </div>

                  {statusMessage.text && (
                    <div className={`m-cf-msg m-cf-msg--${statusMessage.type}`} role="alert">
                      {statusMessage.text}
                    </div>
                  )}

                  <button
                    type="submit"
                    className="m-cf-submit"
                    disabled={isSubmitting}
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 size={18} className="m-cf-spinner" aria-hidden="true" />
                        <span>Sending…</span>
                      </>
                    ) : (
                      <>
                        <Send size={18} aria-hidden="true" />
                        <span>Send Message</span>
                      </>
                    )}
                  </button>
                </form>
              ) : (
                <ThankYouAnimation key="thanks" onReset={handleReset} />
              )}
            </AnimatePresence>
          </div>
        </section>

        {/* 15. Footer */}
        <Footer />
      </main>
    </div>
  );
};

export default MobileHome;
