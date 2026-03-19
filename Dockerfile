FROM node:20-slim

# Install yt-dlp and ffmpeg
RUN apt-get update && apt-get install -y ffmpeg python3 curl && \
    curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp && \
    chmod +x /usr/local/bin/yt-dlp && \
    apt-get clean && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install and build React client
COPY client/package*.json ./client/
RUN cd client && npm install
COPY client/ ./client/
RUN cd client && npm run build

# Install server dependencies
COPY server/package*.json ./server/
RUN cd server && npm install
COPY server/ ./server/

# Copy React build into server's public folder
RUN cp -r client/build server/public

EXPOSE 3000
ENV PORT=3000

CMD ["node", "server/index.js"]
