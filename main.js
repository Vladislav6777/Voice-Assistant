// Voice Assistant Main JavaScript
class VoiceAssistant {
    constructor() {
        this.isListening = false;
        this.recognition = null;
        this.synthesis = null;
        this.currentUtterance = null;
        this.audioPlayer = new Audio(); // Создаем один экземпляр плеера
        this.commandHistory = [];
        this.customCommands = [];
        this.currentUser = null;
        
        this.init();
    }

    init() {
        this.setupSpeechRecognition();
        this.setupSpeechSynthesis();
        this.setupEventListeners();

        // Слушаем событие о доступном обновлении от главного процесса
        if (window.electronAPI) {
            // Запрашиваем текущего пользователя и загружаем его данные
            window.electronAPI.on('session:user', (user) => {
                this.currentUser = user;
                this.loadCommandHistory();
                this.loadCustomCommands();
            });
            window.electronAPI.send('session:get-user');

            window.electronAPI.on('update-found', () => this.showUpdateNotification('downloading'));
            window.electronAPI.on('update-download-progress', (progress) => this.updateDownloadProgress(progress));
            window.electronAPI.on('update-ready', () => this.showUpdateNotification('ready'));

            window.electronAPI.on('system-analysis-result', (result) => {
                this.displayResponse(result);
                this.speakResponse(result);
            });
        }
    }

    setupSpeechRecognition() {
        if ('webkitSpeechRecognition' in window) {
            this.recognition = new webkitSpeechRecognition();
        } else if ('SpeechRecognition' in window) {
            this.recognition = new SpeechRecognition();
        } else {
            console.warn('Speech recognition is not supported in this browser');
            return;
        }

        this.recognition.continuous = false;
        this.recognition.interimResults = true;
        this.recognition.lang = 'ru-RU';

        this.recognition.onstart = () => {
            this.onRecognitionStart();
        };

        this.recognition.onresult = (event) => {
            this.onRecognitionResult(event);
        };

        this.recognition.onerror = (event) => {
            this.onRecognitionError(event);
        };

        this.recognition.onend = () => {
            this.onRecognitionEnd();
        };
    }

    setupSpeechSynthesis() {
        this.synthesis = window.speechSynthesis;
        
        // Wait for voices to be loaded
        if (this.synthesis.getVoices().length === 0) {
            this.synthesis.addEventListener('voiceschanged', () => {
                this.setupVoices();
            });
        } else {
            this.setupVoices();
        }
    }

    setupVoices() {
        const voices = this.synthesis.getVoices();
        this.russianVoice = voices.find(voice => voice.lang.startsWith('ru')) || voices[0];
    }

    setupEventListeners() {
        const voiceBtn = document.getElementById('voiceBtn');
        if (voiceBtn) {
            voiceBtn.addEventListener('click', () => {
                this.toggleListening();
            });
        }

        const logoutBtn = document.getElementById('logout-btn');
        if (logoutBtn) {
            logoutBtn.addEventListener('click', () => {
                if (window.electronAPI) {
                    window.electronAPI.send('auth:logout');
                }
            });
        }

        // Keyboard shortcuts
        document.addEventListener('keydown', (event) => {
            if (event.code === 'Space' && event.ctrlKey) {
                event.preventDefault();
                this.toggleListening();
            }
        });

        // Add visual feedback for voice button
        this.setupVoiceButtonEffects();
    }

    setupVoiceButtonEffects() {
        const voiceBtn = document.getElementById('voiceBtn');
        if (voiceBtn) {
            voiceBtn.addEventListener('mouseenter', () => {
                if (!this.isListening) {
                    anime({
                        targets: voiceBtn,
                        scale: 1.05,
                        duration: 200,
                        easing: 'easeOutQuad'
                    });
                }
            });

            voiceBtn.addEventListener('mouseleave', () => {
                if (!this.isListening) {
                    anime({
                        targets: voiceBtn,
                        scale: 1,
                        duration: 200,
                        easing: 'easeOutQuad'
                    });
                }
            });
        }
    }

    toggleListening() {
        if (!this.recognition) {
            this.displayMessage('Голосовое распознавание не поддерживается в вашем браузере');
            return;
        }

        if (this.isListening) {
            this.stopListening();
        } else {
            this.startListening();
        }
    }

    startListening() {
        this.isListening = true;
        this.updateVoiceButton(true);
        this.updateVoiceStatus('Слушаю... Говорите вашу команду');
        this.showVoiceVisualizer(true);
        
        try {
            this.recognition.start();
        } catch (error) {
            console.error('Error starting recognition:', error);
            this.stopListening();
        }
    }

    stopListening() {
        this.isListening = false;
        if (this.recognition) {
            this.recognition.stop();
        }
        this.updateVoiceButton(false);
        this.updateVoiceStatus('Запись остановлена');
        this.showVoiceVisualizer(false);
    }

    onRecognitionStart() {
        console.log('Speech recognition started');
    }

    onRecognitionResult(event) {
        let transcript = '';
        let isFinal = false;

        for (let i = event.resultIndex; i < event.results.length; i++) {
            transcript += event.results[i][0].transcript;
            if (event.results[i].isFinal) {
                isFinal = true;
            }
        }

        if (transcript) {
            this.updateTranscript(transcript);
            
            if (isFinal) {
                this.processCommand(transcript);
            }
        }
    }

    onRecognitionError(event) {
        console.error('Speech recognition error:', event.error);
        let errorMessage = `Ошибка распознавания: ${event.error}`;

        // Предоставляем более понятные сообщения об ошибках
        if (event.error === 'network') {
            errorMessage = 'Ошибка сети. Проверьте ваше интернет-соединение. Распознавание речи требует доступа к сети.';
        } else if (event.error === 'no-speech') {
            errorMessage = 'Я вас не расслышал. Пожалуйста, попробуйте еще раз.';
        } else if (event.error === 'audio-capture') {
            errorMessage = 'Не удалось получить доступ к микрофону. Проверьте разрешения.';
        } else if (event.error === 'not-allowed') {
            errorMessage = 'Доступ к микрофону запрещен. Пожалуйста, разрешите доступ в настройках.';
        }
        
        this.displayMessage(errorMessage);
        this.stopListening();
    }

    onRecognitionEnd() {
        console.log('Speech recognition ended');
        this.stopListening();
    }

    processCommand(command) {
        const commandText = command.toLowerCase().trim();
        
        // Add to history
        this.addToHistory(commandText, new Date());

        // 1. Check for custom commands first
        const customCommand = this.customCommands.find(cmd => commandText.includes(cmd.text));
        if (customCommand) {
            this.executeCustomCommand(customCommand);
            return;
        }

        // 2. If no custom command found, process built-in commands
        this.processBuiltInCommand(commandText);
    }

    async executeCustomCommand(command) {
        console.log('Executing custom command:', command);
        const isSystemCommand = ['reboot_pc', 'shutdown_pc', 'sleep_pc', 'analyze_pc', 'open_app'].includes(command.action);

        if (isSystemCommand) {
            if (window.electronAPI) {
                window.electronAPI.send('execute-system-command', { action: command.action, value: command.value });
            }
        } else if (command.action === 'open_url') {
            window.open(command.value, '_blank');
        }
        
        const responseText = command.value || `Выполняю команду: ${command.text}`;
        this.displayResponse(responseText);
        this.speakResponse(responseText, command.audioResponse);
    }

    async processBuiltInCommand(commandText) {
        // Process different types of commands
        let response = '';

        // Match built-in commands
        if (commandText.includes('погода')) {
            response = await this.getWeatherResponse(commandText);
        } else if (commandText.includes('время') || commandText.includes('который час')) {
            response = this.getTimeResponse();
        } else if (commandText.includes('новости') || commandText.includes('новость')) {
            response = this.getNewsResponse();
        } else if (commandText.includes('анекдот') || commandText.includes('шутка')) {
            response = this.getJokeResponse();
        } else if (commandText.includes('привет') || commandText.includes('здравствуй')) {
            response = this.getGreetingResponse();
        } else if (commandText.includes('как дела') || commandText.includes('как ты')) {
            response = this.getStatusResponse();
        } else if (commandText.includes('помощь') || commandText.includes('что ты умеешь')) {
            response = this.getHelpResponse();
        } else if (commandText.includes('стоп') || commandText.includes('остановись')) {
            response = this.getStopResponse();
            this.stopListening();
        } else {
            response = this.getDefaultResponse();
        }

        if (response && response.text) {
            this.displayResponse(response.text);
            this.speakResponse(response.text, response.audioFile);
        }
    }

    async getWeatherResponse(commandText) { 
        const settingsKey = `voiceAssistantSettings_${this.currentUser}`;
        const settings = JSON.parse(localStorage.getItem(settingsKey) || '{}');
        const apiKey = settings.openWeatherApiKey;

        if (!apiKey) {
            return { text: 'Ключ API для погоды не настроен. Пожалуйста, добавьте его в настройках.' };
        }

        // Попробуем извлечь город из команды
        const cityMatch = commandText.match(/в городе (.+)/) || commandText.match(/погода в (.+)/);
        const city = cityMatch ? cityMatch[1] : 'Москва'; // Город по умолчанию

        const url = `https://api.openweathermap.org/data/2.5/weather?q=${city}&appid=${apiKey}&units=metric&lang=ru`;

        try {
            const response = await fetch(url);
            if (!response.ok) {
                if (response.status === 404) {
                    return { text: `Извините, я не смог найти город ${city}.` };
                }
                return { text: `Произошла ошибка при запросе погоды. Статус: ${response.status}` };
            }
            const data = await response.json();

            const temp = Math.round(data.main.temp);
            const feelsLike = Math.round(data.main.feels_like);
            const description = data.weather[0].description;
            const windSpeed = Math.round(data.wind.speed);

            const text = `Погода в городе ${data.name}: ${description}. ` +
                         `Температура ${temp} градусов, ощущается как ${feelsLike}. ` +
                         `Ветер ${windSpeed} метров в секунду.`;

            return { text };

        } catch (error) {
            console.error('Weather API error:', error);
            return {
                text: 'Не удалось получить данные о погоде. Проверьте ваше интернет-соединение.'
            };
        };
    }

    getTimeResponse() {
        const now = new Date();
        const timeString = now.toLocaleTimeString('ru-RU', { 
            hour: '2-digit', 
            minute: '2-digit',
            second: '2-digit'
        });
        return {
            text: `Сейчас ${timeString}. Как я могу помочь вам дальше?`,
            audioFile: 'audio/time_1.mp3' // Укажите путь к вашему файлу
        };
    }

    getNewsResponse() {
        const responses = [
            'Вот главные новости дня: технологии продолжают развиваться, искусственный интеллект становится умнее, а голосовые помощники все популярнее.',
            'Последние новости: ученые создали новый алгоритм распознавания речи, который работает на 99% точнее предыдущих версий.',
            'Сегодня в мире: запущен новый спутник для улучшения интернет-соединения, голосовые технологии продолжают захватывать мир.'
        ];
        return {
            text: responses[Math.floor(Math.random() * responses.length)],
            // audioFile: 'path/to/news.mp3' // Добавьте аудиофайл, если есть
        };
    }

    getJokeResponse() {
        const jokes = [
            'Почему программисты не любят природу? Потому что там слишком много багов!',
            'Голосовой помощник заходит в бар. Бармен спрашивает: "Что будете заказывать?" Помощник отвечает: "Синтез речи, пожалуйста!"',
            'Почему компьютер не может устать? Потому что у него всегда есть энергия в проводах!'
        ];
        return {
            text: jokes[Math.floor(Math.random() * jokes.length)],
            audioFile: 'audio/joke_1.mp3' // Укажите путь к вашему файлу
        };
    }

    getGreetingResponse() {
        const responses = [
            'Привет! Я ваш голосовой помощник. Чем могу помочь сегодня?',
            'Здравствуйте! Рад вас слышать. Что вас интересует?',
            'Приветствую! Я готов помочь вам с любыми вопросами.'
        ];
        return {
            text: responses[Math.floor(Math.random() * responses.length)],
            // audioFile: 'path/to/greeting.mp3'
        };
    }

    getStatusResponse() {
        const responses = [
            'У меня все отлично! Я готов помочь вам с любыми задачами.',
            'Я чувствую себя превосходно! Мои алгоритмы работают на полную мощность.',
            'Все системы работают нормально. Чем могу быть полезен?'
        ];
        return {
            text: responses[Math.floor(Math.random() * responses.length)],
            // audioFile: 'path/to/status.mp3'
        };
    }

    getHelpResponse() {
        return {
            text: 'Я могу помочь вам с множеством задач: рассказать погоду, сказать точное время, поделиться новостями или анекдотом. Просто скажите "погода", "время", "новости" или "анекдот".',
            // audioFile: 'path/to/help.mp3'
        };
    }

    getStopResponse() {
        return {
            text: 'Хорошо, я заканчиваю работу. До свидания!',
            // audioFile: 'path/to/stop.mp3'
        };
    }

    getDefaultResponse() {
        const responses = [
            'Извините, я не понял вашу команду. Попробуйте сказать "помощь" для просмотра доступных команд.',
            'Мне нужно больше контекста. Можете уточнить ваш запрос?',
            'Я работаю над пониманием этой команды. Попробуйте одну из быстрых команд ниже.'
        ];
        return {
            text: responses[Math.floor(Math.random() * responses.length)],
            // audioFile: 'path/to/default.mp3'
        };
    }

    displayResponse(text) {
        const typedResponse = document.getElementById('typedResponse');
        if (typedResponse) {
            // Clear previous content
            typedResponse.innerHTML = '';
            
            // Create new Typed instance
            new Typed('#typedResponse', {
                strings: [text],
                typeSpeed: 30,
                showCursor: true,
                cursorChar: '|',
                onComplete: () => {
                    // Add fade-in effect
                    anime({
                        targets: typedResponse,
                        opacity: [0.7, 1],
                        duration: 500,
                        easing: 'easeOutQuad'
                    });
                }
            });
        }
    }

    async speakResponse(text, audioFile) {
        // Если есть аудиофайл, используем его
        if (audioFile) {
            try {
                // Останавливаем предыдущее воспроизведение
                this.audioPlayer.pause();
                this.audioPlayer.currentTime = 0;

                // Устанавливаем устройство вывода из настроек
                const settingsKey = `voiceAssistantSettings_${this.currentUser}`;
                const settings = JSON.parse(localStorage.getItem(settingsKey) || '{}');
                const speakerId = settings.speakerSelect;
                if (speakerId && speakerId !== 'default' && typeof this.audioPlayer.setSinkId === 'function') {
                    await this.audioPlayer.setSinkId(speakerId);
                }

                this.audioPlayer.src = audioFile;
                await this.audioPlayer.play();
                console.log(`Playing audio: ${audioFile}`);
            } catch (error) {
                console.error(`Ошибка воспроизведения файла ${audioFile}:`, error);
                // Если аудиофайл не удалось воспроизвести, используем синтез речи
                this.synthesizeSpeech(text);
            }
            return;
        }

        // Если аудиофайла нет, используем синтез речи
        this.synthesizeSpeech(text);
    }

    synthesizeSpeech(text) {
        if (!this.synthesis || !this.russianVoice) {
            console.warn('Speech synthesis not available');
            return;
        }

        // Stop any current speech
        if (this.currentUtterance) {
            this.synthesis.cancel();
        }

        this.currentUtterance = new SpeechSynthesisUtterance(text);
        this.currentUtterance.voice = this.russianVoice;
        this.currentUtterance.rate = 0.8;
        this.currentUtterance.pitch = 1;
        this.currentUtterance.volume = 0.8;

        this.currentUtterance.onend = () => {
            console.log('Speech synthesis finished');
            this.currentUtterance = null;
        };

        this.synthesis.speak(this.currentUtterance);
    }

    updateVoiceButton(isActive) {
        const voiceBtn = document.getElementById('voiceBtn');
        const micIcon = document.getElementById('micIcon');
        
        if (voiceBtn && micIcon) {
            if (isActive) {
                voiceBtn.classList.add('active');
                // Add pulsing animation
                anime({
                    targets: voiceBtn,
                    scale: [1, 1.1, 1],
                    duration: 1000,
                    loop: true,
                    easing: 'easeInOutSine'
                });
            } else {
                voiceBtn.classList.remove('active');
                anime.remove(voiceBtn);
                anime({
                    targets: voiceBtn,
                    scale: 1,
                    duration: 200,
                    easing: 'easeOutQuad'
                });
            }
        }
    }

    updateVoiceStatus(status) {
        const voiceStatus = document.getElementById('voiceStatus');
        if (voiceStatus) {
            voiceStatus.textContent = status;
            
            // Add fade-in effect
            anime({
                targets: voiceStatus,
                opacity: [0, 1],
                duration: 300,
                easing: 'easeOutQuad'
            });
        }
    }

    showVoiceVisualizer(show) {
        const visualizer = document.getElementById('voiceVisualizer');
        if (visualizer) {
            if (show) {
                visualizer.classList.remove('hidden');
                anime({
                    targets: visualizer,
                    opacity: [0, 1],
                    duration: 300,
                    easing: 'easeOutQuad'
                });
            } else {
                anime({
                    targets: visualizer,
                    opacity: [1, 0],
                    duration: 300,
                    easing: 'easeOutQuad',
                    complete: () => {
                        visualizer.classList.add('hidden');
                    }
                });
            }
        }
    }

    updateTranscript(text) {
        // Update the voice status with interim transcript
        this.updateVoiceStatus(`Вы сказали: "${text}"`);
    }

    displayMessage(message) {
        const typedResponse = document.getElementById('typedResponse');
        if (typedResponse) {
            typedResponse.innerHTML = `<div class="text-slate-600">${message}</div>`;
        }
    }

    addToHistory(command, timestamp) {
        this.commandHistory.push({
            command: command,
            timestamp: timestamp,
            id: Date.now()
        });

        // Keep only last 100 commands
        if (this.commandHistory.length > 100) {
            this.commandHistory = this.commandHistory.slice(-100);
        }

        this.saveCommandHistory();
    }

    saveCommandHistory() {
        try {
            const historyKey = `voiceAssistantHistory_${this.currentUser}`;
            localStorage.setItem(historyKey, JSON.stringify(this.commandHistory));
        } catch (error) {
            console.error('Error saving command history:', error);
        }
    }

    loadCommandHistory() {
        try {
            const historyKey = `voiceAssistantHistory_${this.currentUser}`;
            const saved = localStorage.getItem(historyKey);
            if (saved) {
                this.commandHistory = JSON.parse(saved);
            }
        } catch (error) {
            console.error('Error loading command history:', error);
            this.commandHistory = [];
        }
    }

    loadCustomCommands() {
        // This function is called to ensure the assistant has the latest commands
        // especially after they are changed in the settings page.
        try {
            const commandsKey = `voiceAssistantCustomCommands_${this.currentUser}`;
            const saved = localStorage.getItem(commandsKey);
            this.customCommands = saved ? JSON.parse(saved) : [];
            console.log('Custom commands loaded:', this.customCommands.length);
        } catch (error) {
            console.error('Error loading custom commands:', error);
        }
    }

    getCommandHistory() {
        return this.commandHistory;
    }

    clearCommandHistory() {
        this.commandHistory = [];
        this.saveCommandHistory();
    }

    showUpdateNotification(stage) {
        const notificationBar = document.getElementById('update-notification');
        const message = document.getElementById('update-message');
        const progressContainer = document.getElementById('update-progress-container');
        const percentText = document.getElementById('update-percent');
        const updateButton = document.getElementById('update-now-btn');

        if (notificationBar) {
            notificationBar.classList.remove('hidden');
            if (stage === 'downloading') {
                message.textContent = 'Начинается загрузка обновления...';
                progressContainer.classList.remove('hidden');
                percentText.classList.remove('hidden');
                updateButton.classList.add('hidden');
            } else if (stage === 'ready') {
                message.textContent = 'Обновление готово к установке!';
                progressContainer.classList.add('hidden');
                percentText.classList.add('hidden');
                updateButton.classList.remove('hidden');
                updateButton.onclick = () => {
                    window.electronAPI.send('restart-and-update');
                };
            }
        }
    }

    updateDownloadProgress(progress) {
        const progressBar = document.getElementById('update-progress-bar');
        const percentText = document.getElementById('update-percent');
        const message = document.getElementById('update-message');

        if (progressBar && percentText) {
            const percent = Math.round(progress.percent);
            progressBar.style.width = `${percent}%`;
            percentText.textContent = `${percent}%`;
            message.textContent = 'Идет загрузка обновления...';
        }
    }
}

// Quick command execution
function executeQuickCommand(commandType) {
    const assistant = window.voiceAssistant;
    if (!assistant) return;

    let commandText = '';
    switch (commandType) {
        case 'weather':
            commandText = 'какая погода сегодня';
            break;
        case 'time':
            commandText = 'который час';
            break;
        case 'news':
            commandText = 'последние новости';
            break;
        case 'joke':
            commandText = 'расскажи анекдот';
            break;
    }

    if (commandText) {
        assistant.updateTranscript(`Выполняю быструю команду: "${commandText}"`);
        setTimeout(() => assistant.processCommand(commandText), 100);
    }
}

// Initialize the voice assistant when the page loads
document.addEventListener('DOMContentLoaded', () => {
    window.voiceAssistant = new VoiceAssistant();

    // Reload custom commands when returning to the main page
    window.addEventListener('focus', () => {
        if (window.voiceAssistant) window.voiceAssistant.loadCustomCommands();
    });
    
    // Add some initial animations
    anime({
        targets: '.hover-lift',
        translateY: [20, 0],
        opacity: [0, 1],
        delay: anime.stagger(100),
        duration: 800,
        easing: 'easeOutQuad'
    });

    // Animate the hero section
    anime({
        targets: 'section',
        translateY: [30, 0],
        opacity: [0, 1],
        delay: anime.stagger(200),
        duration: 1000,
        easing: 'easeOutQuad'
    });
});

// Utility functions for other pages
window.VoiceAssistantUtils = {
    formatDate: (date) => {
        return new Intl.DateTimeFormat('ru-RU', {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        }).format(new Date(date));
    },
    
    truncateText: (text, maxLength) => {
        if (text.length <= maxLength) return text;
        return text.substring(0, maxLength) + '...';
    },
    
    getVoiceAssistant: () => {
        return window.voiceAssistant;
    }
};