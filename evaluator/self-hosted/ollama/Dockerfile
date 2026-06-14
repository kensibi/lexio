FROM ollama/ollama:latest

COPY start.sh /usr/local/bin/lexio-judge-start
RUN chmod +x /usr/local/bin/lexio-judge-start

ENV OLLAMA_HOST=0.0.0.0:11434
ENV OLLAMA_MODEL=phi3.5

EXPOSE 11434

ENTRYPOINT ["/usr/local/bin/lexio-judge-start"]
