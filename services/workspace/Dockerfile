# Run npm run saas:build, then build this image with dist/workspace as the context.
FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /app
RUN mkdir /data && chown node:node /data
COPY --chown=node:node server.cjs /app/dist/workspace/server.cjs
COPY --chown=node:node public/ /app/dist/workspace/public/
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8780 WORKSPACE_DB=/data/workspace.sqlite
VOLUME ["/data"]
USER node
EXPOSE 8780
HEALTHCHECK --interval=30s --timeout=4s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node","dist/workspace/server.cjs"]
