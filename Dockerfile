FROM node:20-slim

# Install ffmpeg, python3, yt-dlp via pip (uses Node.js as JS runtime automatically)
RUN apt-get update && apt-get install -y ffmpeg python3 python3-pip && \
    pip3 install yt-dlp --break-system-packages && \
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
