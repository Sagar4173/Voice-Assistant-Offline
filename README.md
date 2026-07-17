# 🎤 Voice Assistant - Offline-First Next.js Project

> **Experience the future of human-AI interaction with our advanced voice assistant featuring stunning visuals, privacy-first design, and lightning-fast performance.**

[![Next.js](https://img.shields.io/badge/Next.js-16.1.6-black?style=for-the-badge&logo=next.js&logoColor=white)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-38B2AC?style=for-the-badge&logo=tailwind-css&logoColor=white)](https://tailwindcss.com/)
[![Web Speech API](https://img.shields.io/badge/Web_Speech_API-Enabled-green?style=for-the-badge)](https://developer.mozilla.org/en-US/docs/Web/API/Web_Speech_API)

## ✨ Features

### 🛡️ **Privacy-First Design**

- **Offline Speech Processing**: Speech-to-text processing using Web Speech API and Whisper WASM models
- **Offline AI Responses**: Local LLM (LaMini-Flan-T5-248M) for generating AI answers without internet
- **No Data Collection**: Your voice data never leaves your browser for speech processing
- **Secure by Default**: End-to-end privacy protection
- **Local Storage**: Conversation history stored safely in your browser

### ⚡ **Lightning Fast Performance**

- **Real-time Recognition**: Instant speech-to-text conversion with live feedback
- **WebWorker Architecture**: Non-blocking background processing
- **Optimized Rendering**: Smooth 60fps animations and responsive UI
- **Performance Metrics**: Real-time monitoring with visual indicators
- **Smart Caching**: Efficient resource management and memory optimization

### 🎯 **Advanced Features**

- **Offline-First Architecture**: Works without internet connection for core speech features and AI responses
- **AI Conversations**: Google Gemini integration for intelligent responses
- **Text-to-Speech**: Synthesized voice responses using Web Speech API
- **Progressive Web App**: Installable with offline capabilities
- **Modern UI**: Responsive design with Tailwind CSS and glass morphism effects
- **Real-time Speech Recognition**: Live transcription with multiple recognition modes

## 🚀 Quick Start

### Prerequisites

- Node.js 18.0.0 or higher
- Modern web browser with microphone access
- Google Gemini API key (required for AI conversations)

### Installation

1. Clone the repository:

```bash
git clone <repository-url>
cd voice-assistant-offline
```

2. Install dependencies:

```bash
npm install
```

3. Set up environment variables:

```bash
cp .env.example .env
```

4. Add your Google Gemini API key to `.env`:

```bash
GEMINI_API_KEY=your_gemini_api_key_here
```

Get your API key from: [Google AI Studio](https://aistudio.google.com/app/apikey)

5. Start the development server:

```bash
npm run dev
```

6. Open [http://localhost:3000](http://localhost:3000) in your browser

## 📁 Project Structure

```
voice-assistant-offline/
├── components/                    # React components
│   ├── VoiceRecorder.tsx         # Voice recording interface
│   ├── SmartVoiceInput.tsx       # Smart text input with shortcuts
│   ├── RealTimeSpeechRecognition.tsx # Live speech recognition
│   ├── PerformanceMetrics.tsx    # Performance monitoring
│   ├── OfflineIndicator.tsx      # Connection status
│   ├── OnboardingExperience.tsx  # Interactive onboarding
│   ├── SettingsPanel.tsx         # User settings panel
│   ├── EnhancedHeader.tsx        # Application header
│   ├── EnhancedMessage.tsx       # Rich message bubbles
│   ├── EnhancedLoading.tsx       # Loading states
│   ├── AccessibilityEnhancement.tsx # Accessibility features
│   ├── NotificationSystem.tsx    # Notification toasts
│   ├── ClientOnly.tsx            # Client-side only wrapper
│   ├── HydrationSafe.tsx         # Hydration-safe wrapper
│   └── SafeTime.tsx              # Safe timestamp component
├── hooks/                         # Custom React hooks
│   ├── useVoiceRecording.ts      # Audio recording logic
│   ├── useWebWorkers.ts          # Worker management & AI integration
│   ├── useLocalLLM.ts            # Local LLM for offline AI responses
│   ├── useOfflineStatus.ts       # Offline detection
│   └── useUserPreferences.ts     # User preferences
├── utils/                         # Utility functions
│   ├── audioUtils.ts             # Audio processing utilities
│   ├── webSpeechSTT.ts           # Web Speech API wrapper
│   ├── ttsEngine.ts              # Text-to-speech engine
│   ├── performanceTracker.ts     # Performance monitoring
│   ├── workerHelpers.ts          # Worker communication helpers
│   ├── offlineQueue.ts           # Offline request queue
│   ├── smartErrorRecovery.ts     # Error recovery logic
│   ├── offlineTest.ts            # Offline testing utilities
│   └── audioFeedback.ts          # Audio feedback sounds
├── pages/                         # Next.js pages
│   ├── index.tsx                 # Main application
│   ├── _app.tsx                  # App configuration
│   ├── _document.tsx             # HTML document
│   └── api/                      # API routes
│       ├── chat.ts               # Gemini AI integration
│       └── health.ts             # Health check endpoint
├── public/                        # Static assets
│   ├── sw.js                     # Service worker
│   ├── manifest.json             # PWA manifest
│   ├── favicon.svg               # Modern favicon
│   ├── icons/                    # PWA icons
│   │   ├── icon-192x192.svg      # App icon 192x192
│   │   └── icon-512x512.svg      # App icon 512x512
│   ├── workers/                  # Web workers
│   │   ├── stt-worker.js         # Speech-to-text worker (Whisper WASM)
│   │   ├── tts-worker.js         # Text-to-speech worker
│   │   └── llm-worker.js         # Local LLM for offline AI responses
│   └── models/                   # AI models
│       ├── tts-model.bin         # TTS model placeholder
│       └── whisper-base.wasm     # Whisper WASM model placeholder
├── types/                         # TypeScript definitions
│   └── index.ts                  # Type definitions
└── styles/                        # CSS styles
    └── globals.css               # Global styles with animations
```

## 🔧 Technical Architecture

### Core Components

1. **Main Application** (`pages/index.tsx`)

   - Voice recording interface with dual modes (recording & real-time)
   - Real-time conversation display with message history
   - Performance metrics and status indicators
   - Modern UI with glass morphism effects

2. **Service Worker** (`public/sw.js`)

   - Offline-first caching strategy
   - Model and asset caching
   - Background sync capabilities

3. **Speech Recognition System**

   - **Web Speech API** (`utils/webSpeechSTT.ts`) - Primary speech recognition
   - **Whisper WASM Worker** (`public/workers/stt-worker.js`) - Fallback for offline processing
   - **Real-time Recognition** (`components/RealTimeSpeechRecognition.tsx`) - Live transcription

4. **Text-to-Speech System**

   - **TTS Engine** (`utils/ttsEngine.ts`) - Speech synthesis coordination
   - **TTS Worker** (`public/workers/tts-worker.js`) - Audio processing
   - **Web Speech API** - Native browser TTS integration

5. **AI Integration**
   - **Cloud AI** (`pages/api/chat.ts`): Google Gemini API for high-quality online responses
   - **Local AI** (`public/workers/llm-worker.js`): LaMini-Flan-T5-248M for offline fallback via Transformers.js
   - Automatic fallback: Gemini online → local LLM offline → queue for retry
   - Conversation context management
   - Error handling and fallbacks

### Data Flow

1. **Voice Input** → `VoiceRecorder` or `RealTimeSpeechRecognition` captures audio
2. **Speech Processing** → Web Speech API or Whisper WASM transcribes speech
3. **AI Processing** → Gemini API generates intelligent response
4. **Speech Synthesis** → TTS engine creates audio response
5. **Playback** → Browser plays synthesized speech

### Performance Targets

- **Speech Recognition**: < 200ms (Web Speech API)
- **API Call**: < 400ms (Gemini), < 5s (local LLM first inference)
- **TTS Synthesis**: < 300ms
- **Total Pipeline**: < 900ms

## 🎛️ Configuration

### Environment Variables

```bash
# Required for AI conversations
GEMINI_API_KEY=your_gemini_api_key_here

# Optional application settings
NEXT_PUBLIC_APP_NAME=Voice Assistant
NEXT_PUBLIC_APP_VERSION=1.0.0
NEXT_PUBLIC_MAX_RECORDING_DURATION=300000  # 5 minutes in ms
NEXT_PUBLIC_AUDIO_SAMPLE_RATE=16000        # 16kHz
NEXT_PUBLIC_ENABLE_PERFORMANCE_LOGGING=true
NEXT_PUBLIC_CACHE_VERSION=v1.0.0
```

### Audio Settings

- **Sample Rate**: 16kHz (configurable)
- **Channels**: Mono
- **Format**: Float32 PCM
- **Chunk Size**: 4096 samples
- **Max Duration**: 5 minutes (configurable)

## 📱 PWA Features

### Installation

- Add to home screen on mobile devices
- Desktop installation support
- Offline functionality for core features

### Capabilities

- Background processing with Web Workers (STT, TTS, LLM)
- Offline speech recognition (Whisper model via Transformers.js)
- Offline AI responses (local LLM via Transformers.js)
- Local conversation storage
- Performance monitoring

## 🔌 API Integration

### Google Gemini API

```typescript
// Example API call to chat endpoint
const response = await fetch("/api/chat", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    message: "Hello, how are you?",
    conversationHistory: [
      { role: "user", content: "Previous message" },
      { role: "assistant", content: "Previous response" },
    ],
  }),
});
```

### Error Handling

- Network failures with offline queuing
- Rate limiting with exponential backoff
- API key validation
- Graceful degradation to text-only mode

## 🛠️ Development

### Available Scripts

```bash
npm run dev          # Start development server
npm run build        # Build for production
npm run start        # Start production server
npm run lint         # Run ESLint
npm run type-check   # Run TypeScript compiler
```

### Code Quality

- TypeScript for type safety
- ESLint for code quality
- Tailwind CSS for consistent styling
- Performance monitoring built-in

### Development Features

- Hot reload in development
- Real-time performance metrics
- Error boundaries for graceful failures
- Comprehensive logging

## 🚀 Deployment

### Vercel (Recommended)

1. Connect your repository to Vercel
2. Add environment variables in Vercel dashboard:
   ```
   GEMINI_API_KEY=your_gemini_api_key_here
   ```
3. Deploy automatically on push

### Other Platforms

1. Build the project:

```bash
npm run build
```

2. Deploy the `.next` folder and `public` assets
3. Ensure environment variables are set
4. Configure HTTPS for microphone access

### Requirements

- Node.js 18+ runtime
- HTTPS for microphone access
- Google Gemini API key for AI features

## 🔍 Browser Compatibility

### Fully Supported

- ✅ Chrome 80+ (Best experience)
- ✅ Edge 80+ (Full features)
- ✅ Firefox 75+ (Most features)
- ✅ Safari 14+ (Core features)

### Required APIs

- **MediaRecorder API** - Voice recording
- **Web Speech API** - Speech recognition & synthesis
- **Web Workers** - Background processing
- **Service Workers** - Offline functionality
- **Web Audio API** - Audio processing
- **Fetch API** - Network requests

### Feature Support Matrix

| Feature               | Chrome | Edge | Firefox | Safari |
| --------------------- | ------ | ---- | ------- | ------ |
| Voice Recording       | ✅     | ✅   | ✅      | ✅     |
| Real-time Recognition | ✅     | ✅   | ⚠️      | ⚠️     |
| Text-to-Speech        | ✅     | ✅   | ✅      | ✅     |
| Offline Mode          | ✅     | ✅   | ✅      | ⚠️     |
| PWA Install           | ✅     | ✅   | ⚠️      | ⚠️     |

## 🐛 Troubleshooting

### Common Issues

**🎤 Microphone Access**

```
Issue: Microphone not working
Solutions:
- Ensure HTTPS connection
- Check browser permissions
- Verify microphone hardware
- Try different browser
```

**🔧 Web Workers**

```
Issue: Workers not loading
Solutions:
- Check browser console for errors
- Verify file paths in network tab
- Clear browser cache
- Disable browser extensions
```

**⚡ Performance Issues**

```
Issue: Slow response times
Solutions:
- Check internet connection
- Monitor performance metrics panel
- Reduce audio quality in settings
- Close other browser tabs
```

**🤖 AI Integration**

```
Issue: AI responses not working
Solutions:
- Verify Gemini API key in .env
- Check API usage limits
- Monitor network requests in DevTools
- Ensure proper API key format
```

**🌐 Offline Functionality**

```
Issue: Offline mode not working
Solutions:
- Ensure service worker is registered
- Check browser's Application tab
- Verify cache storage
- Test with airplane mode
```

## 🎨 Customization

### Themes & Styling

- Modify `styles/globals.css` for global styles
- Customize glass morphism effects
- Adjust animation timings
- Change color schemes

### Voice Settings

- Configure speech recognition language
- Adjust TTS voice parameters
- Modify audio quality settings
- Set custom wake words (future)

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Make your changes
4. Add tests if applicable
5. Commit changes (`git commit -m 'Add amazing feature'`)
6. Push to branch (`git push origin feature/amazing-feature`)
7. Submit a pull request

### Development Guidelines

- Follow TypeScript best practices
- Maintain accessibility standards
- Add performance considerations
- Update documentation

## 📄 License

MIT License - see LICENSE file for details

## 🙏 Acknowledgments

- **Google** for Gemini AI API
- **Whisper** team for speech recognition inspiration
- **Next.js** team for the excellent framework
- **Tailwind CSS** for utility-first styling
- **Web Speech API** community for standards

## 📞 Support

- 🐛 **Issues**: [Create an issue](../../issues) for bugs
- 💬 **Discussions**: [Join discussions](../../discussions) for questions
- 📖 **Documentation**: Check the wiki for detailed guides
- 🔄 **Updates**: Watch the repository for updates

---

**⚠️ Note**: All components are production-ready. The Whisper WASM worker and local LLM worker load real models (`Xenova/whisper-tiny.en` and `Xenova/LaMini-Flan-T5-248M`) via Transformers.js for full offline capability.
