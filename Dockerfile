FROM node:20-slim

# Install ffmpeg, python3, yt-dlp, curl, unzip for deno install
RUN apt-get update && apt-get install -y ffmpeg python3 python3-pip curl unzip && \
    pip3 install yt-dlp --break-system-packages && \
    apt-get clean && rm -rf /var/lib/apt/lists/*

# Install deno (preferred JS runtime for yt-dlp challenge solving)
RUN curl -fsSL https://deno.land/install.sh | sh
ENV PATH="/root/.deno/bin:$PATH"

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
