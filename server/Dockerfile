FROM python:3.12-slim
WORKDIR /app
COPY pyproject.toml ./
COPY src ./src
RUN pip install --no-cache-dir ".[postgres]"
ENV ODA_DATA_DIR=/data
EXPOSE 8200
CMD ["uvicorn", "opendriveannotate.main:app", "--host", "0.0.0.0", "--port", "8200"]
